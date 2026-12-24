import type { Change, Deadline } from "../shared/types.js";
const x = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
export function rss(changes: Change[], home: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Website changes</title><link>${x(home)}</link><description>Changes on the pages you watch</description>${changes.map((c) => `<item><title>${x(`${c.monitorName}: ${c.ai || c.summary}`)}</title><link>${x(c.url)}</link><guid isPermaLink="false">change-${c.id}</guid><pubDate>${new Date(c.at).toUTCString()}</pubDate><description>${x(c.parts.filter((p) => p.kind === "added" || p.kind === "removed").slice(0, 40).map((p) => (p.kind === "added" ? "+ " : "- ") + p.text).join("<br>"))}</description></item>`).join("")}</channel></rss>`;
}
const esc = (s: string) => s.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
/** Calendar lines may hold 75 bytes, and a break must not split a character. */
function fold(l: string): string { let out = "", n = 0; for (const ch of l) { const b = Buffer.byteLength(ch); if (n + b > 73) { out += "\r\n "; n = 1; } out += ch; n += b; } return out; }
export function ics(list: Deadline[]): string {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Website Change Monitor//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Deadlines", ...list.flatMap((d) => { const next = new Date(Date.parse(d.date) + 864e5).toISOString().slice(0, 10); return ["BEGIN:VEVENT", `UID:deadline-${d.monitorId}-${d.date}-${d.label.replace(/\W/g, "")}@website-change-monitor`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next.replace(/-/g, "")}`, `SUMMARY:${esc(`${d.label}: ${d.monitorName}`)}`, `DESCRIPTION:${esc(d.context)}`, `URL:${d.url}`, "END:VEVENT"]; }), "END:VCALENDAR", ""].map(fold).join("\r\n");
}
