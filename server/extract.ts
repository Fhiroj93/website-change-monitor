import type { PageLink } from "../shared/types.js";
import { isElement, parseHtml, remove, select, textOf, type ChildNode, type Element } from "./dom.js";
import { FetchError } from "./fetcher.js";

export interface Extracted { title: string; text: string; links: PageLink[] }
const BLOCK = new Set("address article aside blockquote caption dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol option p pre section summary table tbody tfoot thead tr ul".split(" "));
const SKIP = new Set(["script", "style", "noscript", "template", "svg", "iframe", "canvas", "head"]);

/** Turns HTML into one line per visual block, so a diff shows whole entries. */
export function extract(html: string, type: string, base: string, selector = "", ignore = ""): Extracted {
  if (!/html|xml/i.test(type) && !/^\s*<(?:!doctype|html)/i.test(html)) {
    let text = html;
    if (/json/i.test(type)) try { text = JSON.stringify(JSON.parse(html), null, 2); } catch { /* not valid JSON, so show it as it is */ }
    return { title: "", text: tidy(text), links: [] };
  }
  const doc = parseHtml(html), title = select("title", doc)[0], clean = (t: string) => t.replace(/\s+/g, " ").trim();
  if (ignore.trim()) select(ignore, doc).forEach(remove);
  let roots = select(selector.trim() || "body", doc);
  if (!roots.length) throw new FetchError("The watched part is no longer on the page. The site's layout may have changed");
  // When one match sits inside another, read it only once.
  const chosen = new Set<unknown>(roots);
  roots = roots.filter((r) => { for (let p = r.parent; p; p = p.parent) if (chosen.has(p)) return false; return true; });
  let out = "";
  const walk = (n: ChildNode) => {
    if (n.type === "text") { out += n.data.replace(/\s+/g, " "); return; }
    if (!isElement(n)) return;
    const tag = n.name, at = n.attribs;
    if (SKIP.has(tag) || at.hidden !== undefined || at["aria-hidden"] === "true" || /display\s*:\s*none/i.test(at.style ?? "")) return;
    if (tag === "br") { out += "\n"; return; }
    if (tag === "img" && at.alt) out += ` [${at.alt}] `;
    const block = BLOCK.has(tag);
    if (block) out += "\n";
    n.children.forEach(walk);
    if (block) out += "\n"; else if (tag === "td" || tag === "th") out += " | ";
  };
  roots.forEach((r) => { out += "\n"; walk(r); out += "\n"; });
  const links = new Map<string, PageLink>(), anchors: Element[] = roots.flatMap((r) => [...(r.name === "a" ? [r] : []), ...select("a[href]", r)]);
  for (const a of anchors) {
    try { const u = new URL(a.attribs.href, base); if (/^https?:$/.test(u.protocol)) { u.hash = ""; const t = clean(textOf(a)); if (t && !links.has(u.href)) links.set(u.href, { text: t.slice(0, 200), url: u.href }); } } catch { /* a broken link on the page */ }
  }
  return { title: title ? clean(textOf(title)) : "", text: tidy(out), links: [...links.values()].slice(0, 2000) };
}
const tidy = (s: string) => s.split("\n").map((l) => l.replace(/\s+/g, " ").replace(/(?:\s*\|\s*)+$/, "").replace(/^\s*\|\s*/, "").trim()).filter(Boolean).join("\n").slice(0, 500_000);

/** Counters and clocks that change on every visit and never matter. */
const NOISE = [/\b\d+\s*(?:sec(?:ond)?s?|min(?:ute)?s?|hours?|hrs?)\s+ago\b/gi, /\bjust now\b/gi, /(?:visitors?|visits?|views?|hits?|online(?: users)?)(?: count(?:er)?)?\s*[:\-]?\s*[\d,]+/gi, /\b[\d,]+\s+(?:views?|visitors?|hits)\b/gi, /\b\d{1,2}:\d{2}:\d{2}(?:\s*[ap]m)?\b/gi, /(?:page (?:generated|rendered|loaded) in|execution time).*$/gim];
export function compilePatterns(text: string): RegExp[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^\/(.+)\/([a-z]*)$/.exec(l); try { return m ? new RegExp(m[1], m[2].replace(/[gy]/g, "")) : new RegExp(l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\d+/g, "\\d+"), "i"); } catch { throw new FetchError(`"${l}" isn't a valid pattern`); } });
}
/** The form used for comparing. The original line is kept for display. */
export function comparable(line: string): string { let s = line; for (const n of NOISE) s = s.replace(n, "#"); return s.replace(/\s+/g, " ").trim(); }
export function visible(text: string, patterns: RegExp[]): string[] { return text.split("\n").filter((l) => !patterns.some((p) => p.test(l.slice(0, 2000)))); }

/** Reads "₹1,23,456.50", "$1,299" or "1.299,00 €". */
export function firstNumber(text: string): number | null {
  const m = /-?\d[\d.,  ]*/.exec(text.replace(/(?<=\d)[\u00a0\u202f](?=\d)/g, ""));
  if (!m) return null;
  let s = m[0].trim().replace(/[.,\s]+$/, "").replace(/\s/g, "");
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  if (dot > -1 && comma > -1) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  else if (comma > -1) s = /,\d{1,2}$/.test(s) && s.indexOf(",") === comma ? s.replace(",", ".") : s.replace(/,/g, "");
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
