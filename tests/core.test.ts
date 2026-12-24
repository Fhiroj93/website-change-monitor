import { describe, expect, it } from "vitest";
import { compare, summarize } from "../server/compare";
import { findDeadlines } from "../server/deadlines";
import { comparable, compilePatterns, extract, firstNumber, visible } from "../server/extract";
import { isPublicAddress } from "../server/fetcher";

describe("reading a page", () => {
  const html = `<html><head><title>Notices</title><style>x</style></head><body><nav>Menu</nav><div id="list"><ul><li>First <b>notice</b></li><li><a href="/a.pdf#x">Second notice</a></li></ul><p style="display:none">secret</p><script>bad()</script><table><tr><td>Post</td><td>Clerk</td></tr></table></div></body></html>`;
  it("makes one line per block and resolves links", () => {
    const e = extract(html, "text/html", "https://x.org/n/", "#list");
    expect(e.text).toBe("First notice\nSecond notice\nPost | Clerk");
    expect(e.links).toEqual([{ text: "Second notice", url: "https://x.org/a.pdf" }]);
    expect(e.title).toBe("Notices");
  });
  it("can leave parts out", () => expect(extract(html, "text/html", "https://x.org", "", "nav, table").text).toBe("First notice\nSecond notice"));
  it("says when the part is gone or the selector is wrong", () => { expect(() => extract(html, "text/html", "https://x.org", ".nope")).toThrow(/no longer/); expect(() => extract(html, "text/html", "https://x.org", "##")).toThrow(/valid CSS/); });
  it("prints JSON", () => expect(extract('{"a":1}', "application/json", "https://x.org").text).toBe('{\n"a": 1\n}'));
  it("ignores counters, clocks and chosen patterns", () => {
    expect(comparable("Updated 5 minutes ago, Visitors: 12,345")).toBe(comparable("Updated 9 minutes ago, Visitors: 12,399"));
    expect(visible("Keep\nToken 123\nAd: x", compilePatterns("Token 999\n/^ad:/i"))).toEqual(["Keep"]);
    expect(() => compilePatterns("/(/")).toThrow(/valid pattern/);
  });
  it("reads numbers in several formats", () => {
    for (const [s, n] of [["₹1,23,456.50 only", 123456.5], ["$1,299", 1299], ["1.299,00 €", 1299], ["Price: 49,95", 49.95], ["12 345,60 zł", 12345.6], ["-5", -5], ["1.234.567", 1234567]] as const) expect(firstNumber(s), s).toBe(n);
    expect(firstNumber("none")).toBeNull();
  });
});

describe("comparing", () => {
  it("reports real additions with their links", () => {
    const c = compare(["Header", "Old one", "Footer"], ["Header", "New exam notice", "Old one", "Footer"], [], [{ text: "New exam notice", url: "https://x/n.pdf" }, { text: "Header", url: "https://x/h" }])!;
    expect(c.added).toEqual(["New exam notice"]);
    expect(c.links).toEqual([{ text: "New exam notice", url: "https://x/n.pdf" }]);
    expect(summarize(c)).toBe("New exam notice");
  });
  it("marks changed words inside a line", () => { const c = compare(["Last date to apply is 5 May"], ["Last date to apply is 12 May"])!; expect(c.parts[0].words?.filter((w) => w.mark).map((w) => w.text)).toEqual(["5", "12"]); });
  it("ignores order changes and noise", () => { expect(compare(["a", "b", "c"], ["c", "a", "b"])).toBeNull(); expect(compare(["Views: 10"], ["Views: 11"])).toBeNull(); expect(compare(["a"], ["a"])).toBeNull(); });
  it("shortens long unchanged stretches", () => { const l = Array.from({ length: 50 }, (_, i) => `line ${i}`); expect(compare(l, [...l, "new"])!.parts.map((p) => p.kind)).toEqual(["gap", "same", "same", "added"]); });
  it("stays fast on large pages", () => { const a = Array.from({ length: 8000 }, (_, i) => `row ${i} ${(i * 7919) % 1000}`), b = a.map((x, i) => (i % 3 ? x : x + "!")); const t = Date.now(); compare(a, b); expect(Date.now() - t).toBeLessThan(8000); });
});

describe("deadlines", () => {
  const now = new Date(2026, 4, 1), f = (l: string[], dayFirst = true) => findDeadlines(l, now, dayFirst).map((d) => [d.date, d.label]);
  it("finds dates with a reason to act", () => {
    expect(f(["Last date to apply: 15/06/2026"])).toEqual([["2026-06-15", "Deadline"]]);
    expect(f(["Applications close on 3rd July 2026 at 5 pm"])).toEqual([["2026-07-03", "Deadline"]]);
    expect(f(["The examination will be held on 12.08.2026"])).toEqual([["2026-08-12", "Exam"]]);
    expect(f(["Closing date", "05-06-2026"])).toEqual([["2026-06-05", "Deadline"]]);
    expect(f(["Apply before 20 May"])).toEqual([["2026-05-20", "Deadline"]]);
  });
  it("respects the date order", () => { expect(f(["Deadline: 05/06/2026"])).toEqual([["2026-06-05", "Deadline"]]); expect(f(["Deadline: 05/06/2026"], false)).toEqual([["2026-05-06", "Deadline"]]); });
  it("leaves other dates alone", () => { expect(f(["Published on 10 June 2026", "Last date was 1 January 2026", "Copyright 2026", "Due soon", "Call 9876543210 before noon"])).toEqual([]); });
});
it("knows private addresses", () => { for (const ip of ["127.0.0.1", "10.1.1.1", "169.254.169.254", "::1", "::ffff:7f00:1"]) expect(isPublicAddress(ip)).toBe(false); expect(isPublicAddress("1.1.1.1")).toBe(true); });
