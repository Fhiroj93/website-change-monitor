import { diffArrays, diffWordsWithSpace } from "diff";
import type { PageLink, Part } from "../shared/types.js";
import { comparable } from "./extract.js";

export interface Comparison { parts: Part[]; added: string[]; removed: string[]; links: PageLink[] }
const CONTEXT = 2;

export function compare(before: string[], after: string[], oldLinks: PageLink[] = [], newLinks: PageLink[] = [], unstable: Set<string> = new Set()): Comparison | null {
  const raw = diffArrays(before.map(comparable), after.map(comparable), { timeout: 4000 }) ?? [{ value: before, removed: true, added: false, count: before.length }, { value: after, added: true, removed: false, count: after.length }];
  let i = 0, j = 0;
  const added: string[] = [], removed: string[] = [], parts: Part[] = [];
  for (let k = 0; k < raw.length; k++) {
    const c = raw[k];
    if (!c.removed && !c.added) { parts.push(...after.slice(j, j + c.value.length).map((text) => ({ kind: "same" as const, text }))); i += c.value.length; j += c.value.length; continue; }
    let out: string[] = [], come: string[] = [];
    for (; k < raw.length && (raw[k].removed || raw[k].added); k++) { const n = raw[k].value.length; if (raw[k].removed) { out.push(...before.slice(i, i + n)); i += n; } else { come.push(...after.slice(j, j + n)); j += n; } }
    k--;
    // Lines that differ on every visit are noise, and so are the old lines they replaced.
    const odd = come.filter((x) => unstable.has(x)).length;
    if (odd) { out = odd === come.length ? out.slice(0, Math.max(0, out.length - odd)) : out.filter((_, x) => !unstable.has(come[come.length - out.length + x])); come = come.filter((x) => !unstable.has(x)); }
    removed.push(...out); added.push(...come);
    parts.push(...out.map((text) => ({ kind: "removed" as const, text })), ...come.map((text) => ({ kind: "added" as const, text })));
  }
  // A line that only moved isn't news.
  const count = (l: string[]) => l.reduce((m, x) => m.set(comparable(x), (m.get(comparable(x)) ?? 0) + 1), new Map<string, number>());
  const a = count(added), r = count(removed), moved = (x: string) => (a.get(comparable(x)) ?? 0) > 0 && a.get(comparable(x)) === r.get(comparable(x));
  const realAdded = added.filter((x) => !moved(x)), realRemoved = removed.filter((x) => !moved(x));
  if (!realAdded.length && !realRemoved.length) return null;
  const known = new Set(oldLinks.map((l) => l.url)), text = realAdded.join("\n");
  return { parts: trim(pair(parts.flatMap((p): Part[] => (p.kind !== "same" && moved(p.text) ? (p.kind === "added" ? [{ kind: "same", text: p.text }] : []) : [p])))), added: realAdded, removed: realRemoved, links: newLinks.filter((l) => !known.has(l.url) && text.includes(l.text)).slice(0, 30) };
}

/** Shows an edited line once with its changed words marked, instead of as two lines. */
function pair(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (let i = 0; i < parts.length; ) {
    if (parts[i].kind !== "removed") { out.push(parts[i++]); continue; }
    const gone: Part[] = [], came: Part[] = [];
    while (parts[i]?.kind === "removed") gone.push(parts[i++]);
    while (parts[i]?.kind === "added") came.push(parts[i++]);
    // Match each new line with the old line it most resembles.
    const bag = (t: string) => new Set(t.toLowerCase().split(/\W+/).filter(Boolean)), olds = gone.map((g) => bag(g.text)), used = new Set<number>();
    const matches = came.map((c) => {
      if (gone.length > 60 || c.text.length > 3000) return -1;
      const w = bag(c.text); let best = -1, score = 0.5;
      olds.forEach((o, k) => { if (used.has(k) || gone[k].text.length > 3000) return; let n = 0; for (const x of w) if (o.has(x)) n++; const r = n / Math.max(1, Math.max(w.size, o.size)); if (r >= score) { score = r + 1e-9; best = k; } });
      if (best < 0 && w.size + (olds[0]?.size ?? 0) < 6 && gone.length === 1 && came.length === 1) best = 0;
      if (best >= 0) used.add(best);
      return best;
    });
    gone.forEach((g, k) => { if (!used.has(k)) out.push(g); });
    came.forEach((c, k) => { const g = gone[matches[k]]; out.push(g ? { kind: "added", text: c.text, words: diffWordsWithSpace(g.text, c.text).map((x) => ({ text: x.value, ...(x.added ? { mark: "added" as const } : x.removed ? { mark: "removed" as const } : {}) })) } : c); });
  }
  return out;
}
function trim(parts: Part[]): Part[] {
  const keep = parts.map((_, i) => parts.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((p) => p.kind !== "same"));
  const out: Part[] = [];
  parts.forEach((p, i) => { if (keep[i]) out.push(p); else if (out.at(-1)?.kind !== "gap") out.push({ kind: "gap", text: "" }); });
  return out.slice(0, 600);
}
export function summarize(c: Pick<Comparison, "added" | "removed">): string {
  const short = (s: string) => (s.length > 140 ? s.slice(0, 137).trimEnd() + "…" : s);
  const best = [...c.added].sort((x, y) => Math.min(y.length, 120) - Math.min(x.length, 120))[0];
  if (best) return short(best) + (c.added.length > 1 ? ` (and ${c.added.length - 1} more)` : "");
  return `Removed: ${short(c.removed[0])}${c.removed.length > 1 ? ` (and ${c.removed.length - 1} more)` : ""}`;
}
