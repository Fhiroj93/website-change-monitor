import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z, type ZodType } from "zod";
import type { Change, Deadline, Monitor } from "../shared/types.js";
import { aiReady } from "./ai.js";
import type { Db } from "./db.js";
import type { Engine } from "./engine.js";
import { compilePatterns } from "./extract.js";
import { ics, rss } from "./feeds.js";
import { FetchError } from "./fetcher.js";
import { mailReady, send } from "./notify.js";
import { pickerPage } from "./picker.js";

class UserError extends Error { constructor(message: string, readonly status: 400 | 401 | 404 | 502 = 400) { super(message); } }
const text = (max: number) => z.string().trim().max(max).default("");
const url = z.string().trim().max(2000).transform((s) => (/^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : "https://" + s)).refine((s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && (u.hostname.includes(".") || u.hostname === "localhost" || u.hostname.includes(":")); } catch { return false; } }, "Enter a web address, such as https://example.com/notices");
const monitor = z.object({
  name: text(120), url, intervalMinutes: z.number().int().min(5, "The shortest interval is 5 minutes").max(43200), selector: text(500), ignoreSelectors: text(1000), ignorePatterns: text(5000), mode: z.enum(["any", "keywords", "number"]), keywords: text(1000), numberRule: z.enum(["change", "below", "above"]), numberValue: z.number().nullable(),
  dayFirst: z.boolean(), useBrowser: z.boolean(), paused: z.boolean(), muted: z.boolean(), tag: text(40),
}).refine((m) => m.mode !== "keywords" || m.keywords.trim(), { message: "Add at least one word to look for", path: ["keywords"] }).refine((m) => m.mode !== "number" || m.numberRule === "change" || m.numberValue !== null, { message: "Enter the number to compare with", path: ["numberValue"] });
const hook = z.url({ protocol: /^https?$/, error: "Enter the full address, starting with https://" }).max(1000);
const channel = z.intersection(z.object({ name: z.string().trim().min(1, "Give it a name").max(60), enabled: z.boolean().default(true) }), z.discriminatedUnion("type", [z.object({ type: z.literal("email"), to: z.email("Enter a valid email address") }), z.object({ type: z.literal("telegram"), token: z.string().trim().regex(/^\d+:[\w-]{20,}$/, "That doesn't look like a bot token from BotFather"), chatId: z.string().trim().regex(/^(-?\d+|@\w+)$/, "A chat ID is a number or a @channel name") }), z.object({ type: z.enum(["discord", "slack", "webhook"]), url: hook }), z.object({ type: z.literal("ntfy"), url: hook.refine((u) => new URL(u).pathname.length > 1, "Include the topic, such as https://ntfy.sh/my-topic") })]));

export interface AppOptions { /** For the version that runs inside one browser. */ online?: boolean; password?: string; trustProxy?: boolean; secure?: boolean }
const sha = (s: string) => createHash("sha256").update(s).digest();

export function createApp(db: Db, engine: Engine, o: AppOptions = {}) {
  const app = new Hono();
  const setting = (k: string, make: () => string) => { const v = db.get<{ value: string }>("select value from settings where key=?", k)?.value; if (v) return v; const n = make(); db.run("insert into settings values (?,?)", k, n); return n; };
  const secret = setting("secret", () => randomBytes(32).toString("hex")), feedKey = () => setting("feedKey", () => randomBytes(18).toString("base64url"));
  // The cookie is tied to the password, so changing it signs everyone out.
  const token = o.password ? sha(secret + o.password).toString("hex") : "";
  const allowed = (c: Context) => !o.password || timingSafeEqual(sha(getCookie(c, "wcm") ?? ""), sha(token));
  const body = async <T,>(c: Context, s: ZodType<T>) => { const r = s.safeParse(await c.req.json().catch(() => null)); if (!r.success) throw new UserError(r.error.issues[0].path.length ? r.error.issues[0].message : "Some details are missing"); return r.data; };
  const num = (c: Context) => { const n = Number(c.req.param("id")); if (!Number.isSafeInteger(n) || n < 1) throw new UserError("Not found", 404); return n; };

  app.onError((e, c) => { if (e instanceof UserError) return c.json({ error: e.message }, e.status); if (e instanceof FetchError) return c.json({ error: e.message }, 400); console.error(e); return c.json({ error: "Something went wrong on the server. Check its log for details" }, 500); });
  app.use(async (c, next) => { await next(); c.header("X-Content-Type-Options", "nosniff"); c.header("Referrer-Policy", "no-referrer"); if (!c.res.headers.has("Content-Security-Policy")) c.header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'"); });
  app.use("/api/*", bodyLimit({ maxSize: 5 * 1024 * 1024 }));
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!["GET", "HEAD"].includes(c.req.method)) { const origin = c.req.header("origin"), host = (o.trustProxy && c.req.header("x-forwarded-host")) || c.req.header("host"); if (origin && (origin === "null" || new URL(origin).host !== host)) return c.json({ error: "Request blocked: it came from another site" }, 403); if (c.req.method !== "DELETE" && !c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "Send JSON" }, 415); }
    await next();
  });
  app.get("/api/health", (c) => { db.get("select 1"); return c.json({ ok: true }); });

  let tries = 0, until = 0;
  app.get("/api/session", (c) => c.json(allowed(c) ? { signedIn: true, needsPassword: !!o.password, online: !!o.online, mail: mailReady(), ai: aiReady(), feedKey: feedKey() } : { signedIn: false }));
  app.post("/api/login", async (c) => {
    if (Date.now() < until) return c.json({ error: "Too many attempts. Wait a minute and try again" }, 429);
    const { password } = await body(c, z.object({ password: z.string().max(500) }));
    if (!o.password || !timingSafeEqual(sha(password), sha(o.password))) { if (++tries >= 8) { tries = 0; until = Date.now() + 60_000; } return c.json({ error: "Wrong password" }, 401); }
    tries = 0; setCookie(c, "wcm", token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: 60 * 86400, secure: !!o.secure });
    return c.json({ ok: true });
  });
  app.post("/api/logout", (c) => { deleteCookie(c, "wcm", { path: "/" }); return c.json({ ok: true }); });

  const list = (where = "", ...p: (string | number)[]) => db.all<Record<string, unknown>>(`select c.*, m.name as monitorName, m.url from changes c join monitors m on m.id=c.monitorId ${where}`, ...p).map((r) => ({ ...r, parts: JSON.parse(r.parts as string), links: JSON.parse(r.links as string), read: !!r.read, matched: !!r.matched }) as unknown as Change);
  const dates = (all = false) => db.all<Record<string, unknown>>(`select d.id, d.monitorId, d.date, d.label, d.context, d.dismissed, m.name as monitorName, m.url from deadlines d join monitors m on m.id=d.monitorId where d.date>=date('now','localtime') ${all ? "" : "and d.dismissed=0"} order by d.date limit 500`).map((d) => ({ ...d, dismissed: !!d.dismissed }) as unknown as Deadline);
  // Feed readers and calendars can't sign in, so these use a long secret in the address.
  const feed = (c: Context) => { if (!timingSafeEqual(sha(c.req.query("key") ?? ""), sha(feedKey()))) throw new UserError("Not found", 404); };
  app.get("/api/feed.xml", (c) => { feed(c); return c.body(rss(list("where c.matched=1 order by c.id desc limit 60"), new URL(c.req.url).origin), 200, { "Content-Type": "application/rss+xml; charset=utf-8" }); });
  app.get("/api/deadlines.ics", (c) => { feed(c); return c.body(ics(dates()), 200, { "Content-Type": "text/calendar; charset=utf-8" }); });

  app.use("/api/*", async (c, next) => { if (!allowed(c)) return c.json({ error: "Sign in to continue" }, 401); await next(); });
  const COLS = "id,name,url,intervalMinutes,selector,ignoreSelectors,ignorePatterns,mode,keywords,numberRule,numberValue,dayFirst,useBrowser,paused,muted,tag,createdAt,lastCheckedAt,lastChangedAt,nextCheckAt,error,failures,lastNumber,(select count(*) from changes c where c.monitorId=monitors.id and c.read=0) as unread";
  const view = (r: Record<string, unknown>) => ({ ...r, dayFirst: !!r.dayFirst, useBrowser: !!r.useBrowser, paused: !!r.paused, muted: !!r.muted }) as unknown as Monitor;
  const one = (id: number) => { const r = db.get<Record<string, unknown>>(`select ${COLS} from monitors where id=?`, id); if (!r) throw new UserError("This page isn't being watched any more", 404); return view(r); };
  const prepare = (m: z.infer<typeof monitor>) => { compilePatterns(m.ignorePatterns); return { ...m, name: m.name || new URL(m.url).hostname.replace(/^www\./, "") }; };

  app.get("/api/monitors", (c) => c.json(db.all<Record<string, unknown>>(`select ${COLS} from monitors order by name collate nocase`).map(view)));
  app.post("/api/preview", async (c) => c.json(await engine.preview(await body(c, monitor))));
  app.post("/api/monitors", async (c) => { const m = prepare(await body(c, monitor)), id = db.insert("monitors", { ...m, createdAt: new Date().toISOString() }); await engine.check(id); return c.json(one(id), 201); });
  app.get("/api/monitors/:id", (c) => c.json({ ...one(num(c)), text: db.get<{ text: string | null }>("select text from monitors where id=?", num(c))?.text ?? "" }));
  app.put("/api/monitors/:id", async (c) => {
    const old = one(num(c)), m = prepare(await body(c, monitor));
    // A different address or area can't be compared with the old text, so start fresh.
    const reset = old.url !== m.url || old.selector !== m.selector || old.ignoreSelectors !== m.ignoreSelectors || old.useBrowser !== m.useBrowser;
    db.update("monitors", old.id, { ...m, ...(reset ? { text: null, etag: "", modified: "", lastNumber: null, failures: 0, error: "" } : {}), nextCheckAt: reset || (old.paused && !m.paused) ? 0 : Math.min(old.nextCheckAt, Date.now() + m.intervalMinutes * 60_000) });
    if (reset) db.run("delete from deadlines where monitorId=?", old.id);
    if (reset && !m.paused) await engine.check(old.id);
    return c.json(one(old.id));
  });
  app.delete("/api/monitors/:id", (c) => { db.run("delete from monitors where id=?", num(c)); return c.json({ ok: true }); });
  app.post("/api/monitors/:id/check", async (c) => { const id = one(num(c)).id, changed = await engine.check(id); return c.json({ changed, monitor: one(id) }); });

  app.get("/api/changes", (c) => { const id = Number(c.req.query("monitor")) || 0, before = Number(c.req.query("before")) || Number.MAX_SAFE_INTEGER; return c.json(id ? list("where c.monitorId=? and c.id<? order by c.id desc limit 30", id, before) : list("where c.matched=1 and c.id<? order by c.id desc limit 30", before)); });
  app.post("/api/changes/read", async (c) => { const d = await body(c, z.object({ monitor: z.number().int().optional() })); if (d.monitor) db.run("update changes set read=1 where monitorId=?", d.monitor); else db.run("update changes set read=1"); return c.json({ ok: true }); });
  app.get("/api/deadlines", (c) => c.json(dates(true)));
  app.post("/api/deadlines/:id", async (c) => { const d = await body(c, z.object({ dismissed: z.boolean() })); db.run("update deadlines set dismissed=? where id=?", Number(d.dismissed), num(c)); return c.json({ ok: true }); });

  // Secrets never travel back to the browser in full.
  const hidden = "saved";
  app.get("/api/channels", (c) => c.json(engine.channels().map((x) => ("token" in x ? { ...x, token: hidden } : x))));
  const keepToken = (d: unknown, id?: number) => { const x = d as { type?: string; token?: string }; if (id && x?.type === "telegram" && x.token === hidden) { const old = engine.channels().find((y) => y.id === id); if (old && "token" in old) x.token = old.token; } return x; };
  const parseChannel = async (c: Context, id?: number) => { const r = channel.safeParse(keepToken(await c.req.json().catch(() => null), id)); if (!r.success) throw new UserError(r.error.issues[0].message); const { name, enabled, ...config } = r.data; return { name, enabled, config: JSON.stringify(config) }; };
  app.post("/api/channels", async (c) => { db.insert("channels", await parseChannel(c)); return c.json({ ok: true }, 201); });
  app.put("/api/channels/:id", async (c) => { db.update("channels", num(c), await parseChannel(c, num(c))); return c.json({ ok: true }); });
  app.delete("/api/channels/:id", (c) => { db.run("delete from channels where id=?", num(c)); return c.json({ ok: true }); });
  app.post("/api/channels/:id/test", async (c) => { const x = engine.channels().find((y) => y.id === num(c)); if (!x) throw new UserError("Not found", 404); try { await send(x, { kind: "test", title: "Test from Website Change Monitor", body: "Notifications are working.", url: new URL(c.req.url).origin }); } catch (e) { throw new UserError((e as Error).message, 502); } return c.json({ ok: true }); });
  app.get("/api/reminders", (c) => c.json({ days: engine.reminderDays() }));
  app.put("/api/reminders", async (c) => { const d = await body(c, z.object({ days: z.array(z.number().int().min(0).max(60)).max(6) })); db.run("insert into settings values ('reminderDays',?) on conflict do update set value=excluded.value", d.days.join(",")); return c.json({ ok: true }); });
  app.post("/api/feed-key", (c) => { db.run("delete from settings where key='feedKey'"); return c.json({ feedKey: feedKey() }); });

  app.get("/api/export", (c) => c.json(db.all<Record<string, unknown>>("select name,url,intervalMinutes,selector,ignoreSelectors,ignorePatterns,mode,keywords,numberRule,numberValue,dayFirst,useBrowser,paused,muted,tag from monitors").map(view), 200, { "Content-Disposition": 'attachment; filename="watched-pages.json"' }));
  app.post("/api/import", async (c) => { const all = await body(c, z.array(monitor).max(1000)); let added = 0; db.tx(() => { for (const m of all.map(prepare)) { if (db.get("select 1 from monitors where url=? and selector=?", m.url, m.selector)) continue; db.insert("monitors", { ...m, createdAt: new Date().toISOString() }); added++; } }); return c.json({ added }); });

  app.get("/api/pick", async (c) => {
    const u = url.safeParse(c.req.query("url") ?? ""); if (!u.success) throw new UserError("Enter a web address first");
    const nonce = randomBytes(16).toString("base64"); let html: string;
    try { const { page } = await engine.read({ url: u.data, selector: "", ignoreSelectors: "", useBrowser: c.req.query("browser") === "1" }); html = pickerPage(page.body, page.url, nonce); } catch (e) { html = `<!doctype html><p style="font:18px system-ui;padding:2rem">${(e as Error).message.replace(/</g, "&lt;")}</p>`; }
    return c.body(html, 200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src * 'unsafe-inline'; img-src * data:; font-src * data:; frame-ancestors 'self'` });
  });
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  return app;
}
