import type { Channel, Monitor, MonitorInput } from "../shared/types.js";
import { aiReady, describe } from "./ai.js";
import { compare, summarize } from "./compare.js";
import type { Db } from "./db.js";
import { findDeadlines } from "./deadlines.js";
import { compilePatterns, extract, firstNumber, visible } from "./extract.js";
import { fetchPage, type FetchOptions } from "./fetcher.js";
import { send, type Message } from "./notify.js";

type Row = Omit<Monitor, "dayFirst" | "useBrowser" | "paused" | "muted" | "unread"> & { dayFirst: number; useBrowser: number; paused: number; muted: number; text: string | null; links: string; etag: string; modified: string };
export interface EngineOptions { allowPrivate?: boolean; publicUrl?: string; keepChanges?: number; confirmDelayMs?: number; fetcher?: typeof fetchPage; sender?: typeof send }
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Tell the person after this many failed checks in a row, not after a single hiccup. */
const ALERT_AFTER = 3;

export class Engine {
  private running = new Set<number>();
  private hosts = new Set<string>();
  private timer?: NodeJS.Timeout;
  private get: typeof fetchPage;
  private deliver: typeof send;
  constructor(readonly db: Db, readonly opts: EngineOptions = {}) { this.get = opts.fetcher ?? fetchPage; this.deliver = opts.sender ?? send; }

  async read(m: Pick<MonitorInput, "url" | "selector" | "ignoreSelectors" | "useBrowser">, extra: FetchOptions = {}) {
    const page = await this.get(m.url, { allowPrivate: this.opts.allowPrivate, useBrowser: !!m.useBrowser, ...extra });
    return { page, ...(page.notModified ? { title: "", text: "", links: [] } : extract(page.body, page.type, page.url, m.selector, m.ignoreSelectors)) };
  }

  /** Loads the page twice, so parts that change on every visit can be pointed out before saving. */
  async preview(m: MonitorInput) {
    const a = await this.read(m), patterns = compilePatterns(m.ignorePatterns), lines = visible(a.text, patterns);
    await new Promise((r) => setTimeout(r, this.opts.confirmDelayMs ?? 1500));
    const b = await this.read(m).catch(() => a), c = compare(lines, visible(b.text, patterns));
    return { title: a.title, lines: lines.slice(0, 400), total: lines.length, number: firstNumber(lines.join("\n")), unstable: c ? [...new Set(c.added)].slice(0, 20) : [], deadlines: findDeadlines(lines, new Date(), m.dayFirst), needsBrowser: !m.useBrowser && !m.selector && lines.join(" ").length < 200 && /<script/i.test(a.page.body) };
  }

  /** Checks one page. Returns true when something worth telling was found. */
  async check(id: number): Promise<boolean> {
    if (this.running.has(id)) return false;
    this.running.add(id);
    const now = new Date();
    try {
      const m = this.db.get<Row>("select * from monitors where id=?", id);
      if (!m) return false;
      const every = m.intervalMinutes * 60_000;
      try {
        const patterns = compilePatterns(m.ignorePatterns), first = m.text === null;
        let got = await this.read({ ...m, useBrowser: !!m.useBrowser }, first ? {} : { etag: m.etag, modified: m.modified });
        const recovered = m.failures >= ALERT_AFTER;
        // Spread checks out a little so many pages don't all run at the same moment.
        const done = { lastCheckedAt: now.toISOString(), nextCheckAt: Date.now() + every + Math.floor(Math.random() * Math.min(60_000, every * 0.05)), error: "", failures: 0 };
        if (recovered) await this.notify(m, { kind: "recovered", title: `${m.name} is back`, body: "The page can be read again.", url: m.url });
        if (got.page.notModified) { this.db.update("monitors", id, done); return false; }

        const lines = visible(got.text, patterns);
        this.saveDeadlines(m, lines, now);
        let c = first ? null : compare(visible(m.text!, patterns), lines, JSON.parse(m.links), got.links);
        if (c) {
          // Look again before telling anyone. Half-loaded pages and rotating banners usually differ the second time.
          await new Promise((r) => setTimeout(r, this.opts.confirmDelayMs ?? 8000));
          const again = await this.read({ ...m, useBrowser: !!m.useBrowser }), l2 = visible(again.text, patterns), shaky = compare(lines, l2);
          if (shaky) { c = compare(visible(m.text!, patterns), l2, JSON.parse(m.links), again.links, new Set([...shaky.added, ...shaky.removed])); got = again; }
        }
        const number = firstNumber(lines.join("\n")), state = { ...done, text: got.text, links: JSON.stringify(got.links), etag: got.page.etag, modified: got.page.modified, lastNumber: number };
        if (!c) { this.db.update("monitors", id, state); return false; }

        const words = m.keywords.split(/[\n,]/).map((k) => k.trim().toLowerCase()).filter(Boolean), was = m.lastNumber;
        let matched = true, summary = summarize(c);
        if (m.mode === "keywords") matched = words.length === 0 || c.added.some((l) => words.some((w) => l.toLowerCase().includes(w)));
        if (m.mode === "number") {
          const v = m.numberValue;
          matched = number !== null && number !== was && (m.numberRule === "change" || (v !== null && (m.numberRule === "below" ? number <= v && (was === null || was > v) : number >= v && (was === null || was < v))));
          summary = `${was?.toLocaleString("en") ?? "Unknown"} became ${number?.toLocaleString("en") ?? "unknown"}`;
        }
        let ai = "";
        if (matched && aiReady()) ai = await describe(m.name, c.added, c.removed).catch((e) => (console.error("AI summary:", e.message), ""));
        const changeId = this.db.tx(() => {
          if (!this.db.get("select 1 from monitors where id=?", id)) return 0;
          this.db.update("monitors", id, { ...state, lastChangedAt: now.toISOString() });
          const n = this.db.insert("changes", { monitorId: id, at: now.toISOString(), summary, ai, parts: JSON.stringify(c.parts), links: JSON.stringify(c.links), added: c.added.length, removed: c.removed.length, matched, read: !matched });
          this.db.run("delete from changes where monitorId=? and id not in (select id from changes where monitorId=? order by id desc limit ?)", id, id, this.opts.keepChanges ?? 200);
          return n;
        });
        if (!changeId || !matched) return false;
        const links = c.links.slice(0, 5).map((l) => `${l.text}: ${l.url}`).join("\n");
        await this.notify(m, { kind: "change", title: `${m.name} changed`, body: [ai || summary, !ai && c.added.length > 1 ? c.added.slice(0, 8).map((l) => "+ " + (l.length > 300 ? l.slice(0, 299) + "…" : l)).join("\n") : "", links].filter(Boolean).join("\n\n"), url: m.url, data: { monitor: { id, name: m.name, url: m.url }, added: c.added.slice(0, 200), removed: c.removed.slice(0, 200), links: c.links } });
        return true;
      } catch (e) {
        const error = (e as Error).message, failures = m.failures + 1;
        // Wait longer after each failure, up to a day, so a broken site isn't hammered.
        this.db.update("monitors", id, { lastCheckedAt: now.toISOString(), error, failures, nextCheckAt: Date.now() + Math.max(every, Math.min(864e5, every * 2 ** Math.min(failures - 1, 6))) });
        if (failures === ALERT_AFTER) await this.notify(m, { kind: "error", title: `${m.name} can't be checked`, body: `${error}. It failed ${ALERT_AFTER} times in a row. You'll hear when it works again.`, url: m.url });
        return false;
      }
    } finally { this.running.delete(id); }
  }

  private saveDeadlines(m: Row, lines: string[], now: Date) {
    const found = findDeadlines(lines, now, !!m.dayFirst);
    this.db.tx(() => {
      for (const d of found) this.db.run("insert into deadlines (monitorId,date,label,context) values (?,?,?,?) on conflict do update set context=excluded.context", m.id, d.date, d.label, d.context);
      // A date that left the page was moved or withdrawn, so it shouldn't trigger a reminder.
      for (const old of this.db.all<{ id: number; date: string; label: string }>("select id, date, label from deadlines where monitorId=? and date>=?", m.id, day(now))) if (!found.some((d) => d.date === old.date && d.label === old.label)) this.db.run("delete from deadlines where id=?", old.id);
    });
  }

  channels(): Channel[] { return this.db.all<{ id: number; name: string; enabled: number; config: string }>("select * from channels order by id").map((c) => ({ ...JSON.parse(c.config), id: c.id, name: c.name, enabled: !!c.enabled })); }
  private async notify(m: { muted: number }, msg: Message) {
    if (m.muted) return;
    await Promise.all(this.channels().filter((c) => c.enabled).map(async (c) => { for (let t = 0; t < 2; t++) try { return await this.deliver(c, msg); } catch (e) { if (t) console.error((e as Error).message); else await new Promise((r) => setTimeout(r, 1500)); } }));
  }

  reminderDays(): number[] { const v = this.db.get<{ value: string }>("select value from settings where key='reminderDays'")?.value ?? "3,1"; return v.split(",").map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 60); }
  async remind(now = new Date()) {
    const days = this.reminderDays().sort((a, b) => a - b);
    for (const d of this.db.all<{ id: number; date: string; label: string; context: string; reminded: string; name: string; url: string; muted: number }>("select d.*, m.name, m.url, m.muted from deadlines d join monitors m on m.id=d.monitorId where d.dismissed=0 and m.paused=0 and d.date>=?", day(now))) {
      const left = Math.round((Date.parse(d.date) - Date.parse(day(now))) / 864e5), step = days.find((n) => left <= n), sent = d.reminded.split(",").filter(Boolean).map(Number);
      if (step === undefined || sent.some((n) => n <= step)) continue;
      this.db.update("deadlines", d.id, { reminded: [...sent, step].join(",") });
      await this.notify(d, { kind: "deadline", title: `${d.label} ${left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`}: ${d.name}`, body: d.context, url: d.url, data: { date: d.date, label: d.label } });
    }
  }

  /** Checks a few pages whose time has come, one after the other. For places without a clock of their own. */
  async due(max: number): Promise<boolean> {
    let changed = false;
    for (const m of this.db.all<{ id: number }>("select id from monitors where paused=0 and nextCheckAt<=? order by nextCheckAt limit ?", Date.now(), max)) changed = (await this.check(m.id)) || changed;
    return changed;
  }
  start() {
    let reminded = "";
    const tick = () => {
      for (const m of this.db.all<{ id: number; url: string }>("select id, url from monitors where paused=0 and nextCheckAt<=? order by nextCheckAt limit 50", Date.now())) {
        let host = m.url; try { host = new URL(m.url).host; } catch { /* checked when saved */ }
        // At most four at once, and never two on the same site.
        if (this.hosts.size >= 4 || this.hosts.has(host) || this.running.has(m.id)) continue;
        this.hosts.add(host);
        this.check(m.id).catch((e) => console.error(`Check ${m.id}:`, e)).finally(() => setTimeout(() => this.hosts.delete(host), 1000));
      }
      const now = new Date(), hour = `${day(now)}T${now.getHours()}`;
      if (hour !== reminded && now.getHours() >= 8) { reminded = hour; this.remind(now).catch((e) => console.error("Reminders:", e)); }
    };
    tick();
    this.timer = setInterval(tick, 5000);
  }
  stop() { clearInterval(this.timer); }
}
