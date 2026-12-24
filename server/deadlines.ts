import * as chrono from "chrono-node";

/** Words that make a date something to act on. The first match names the deadline. */
const CUES: [RegExp, string][] = [
  [/\b(last date|closing date|deadline|apply (?:by|before|till|until)|applications? (?:close|end|due)|submi(?:t|ssion)\b.{0,30}\b(?:by|before|date|due)|due (?:on|by|date)?|closes? (?:on|at)|ends? on|valid (?:till|until|upto|up to)|expires?|register (?:by|before)|registration (?:closes?|ends?)|on or before|no later than|offer ends|sale ends|अंतिम तिथि|आवेदन की अंतिम)/i, "Deadline"],
  [/\b(exam(?:ination)?s?|test|interview|counsell?ing|viva)\b.{0,60}\b(date|on|scheduled|held|from)\b|\bexam(?:ination)? date|परीक्षा/i, "Exam"],
  [/\b(results?|admit card|hall ticket|merit list|answer key)\b.{0,60}\b(on|by|declared|released?|available|date)\b/i, "Release"],
  [/\b(starts?|begins?|opens?|commenc\w+|launch\w*|webinar|event|conference|workshop)\b.{0,40}\b(on|from|date)\b/i, "Starts"],
];
export interface Found { date: string; label: string; context: string }
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function findDeadlines(lines: string[], now: Date, dayFirst: boolean): Found[] {
  const parser = dayFirst ? chrono.en.GB : chrono.en.casual, out = new Map<string, Found>(), today = iso(now), limit = iso(new Date(now.getTime() + 3 * 365 * 864e5));
  lines.forEach((line, i) => {
    const s = line.slice(0, 1200);
    if (!/\d|जनवरी/.test(s)) return;
    // A table or form often has the label on the line before the date.
    const before = s.length < 40 && i > 0 && lines[i - 1].length < 80 && !/\d/.test(lines[i - 1]) ? lines[i - 1] + " " : "", text = before + s;
    const fixed = text.replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/g, "$1/$2/$3").replace(/\b(\d{1,2})-(\d{1,2})-(\d{4})\b/g, "$1/$2/$3");
    const cues = CUES.flatMap(([re, label]) => [...fixed.matchAll(new RegExp(re.source, "gi"))].map((m) => ({ at: m.index, label })));
    if (!cues.length) return;
    for (const r of parser.parse(fixed, now, { forwardDate: true })) {
      if (!r.start.isCertain("day") || !r.start.isCertain("month")) continue;
      const d = iso((r.end && r.end.isCertain("day") ? r.end : r.start).date());
      if (d < today || d > limit) continue;
      const near = cues.map((c) => ({ ...c, gap: c.at <= r.index ? r.index - c.at : (c.at - r.index) * 2 })).sort((a, b) => a.gap - b.gap)[0];
      if (near.gap > 160) continue;
      const context = text.length > 220 ? "…" + text.slice(Math.max(0, r.index - 110), r.index + 110).trim() + "…" : text, key = d + near.label;
      if (!out.has(key)) out.set(key, { date: d, label: near.label, context });
    }
  });
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 40);
}
