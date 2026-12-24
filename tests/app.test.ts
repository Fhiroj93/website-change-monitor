import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { Db } from "../server/db";
import { Engine } from "../server/engine";
import { fetchPage } from "../server/fetcher";
import type { Message } from "../server/notify";
import { EMPTY, type MonitorInput } from "../shared/types";

let site: http.Server, base = "", page = "", status = 200, hits = 0, flicker = false;
let db: Db, engine: Engine, app: ReturnType<typeof createApp>, sent: Message[], cookie = "";
beforeAll(async () => {
  site = http.createServer((q, r) => {
    hits++;
    if (q.url === "/hook") { r.end("ok"); return; }
    if (q.url === "/move") { r.writeHead(302, { location: "/" }).end(); return; }
    if (q.url === "/bomb") { r.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(zlib.gzipSync(Buffer.alloc(30_000_000, "a"))); return; }
    if (q.url === "/latin") { r.writeHead(200, { "content-type": "text/html; charset=iso-8859-1" }).end(Buffer.from("<p>caf\xe9</p>", "latin1")); return; }
    if (q.url === "/file.pdf") { r.writeHead(200, { "content-type": "application/pdf" }).end(Buffer.from([1, 0, 2, status % 255])); return; }
    r.writeHead(status, { "content-type": "text/html" }).end(`<title>T</title><body>${page}${flicker ? `<p>Ad ${hits}x</p>` : ""}<p>Visitors: ${hits}</p></body>`);
  });
  await new Promise<void>((d) => site.listen(0, "127.0.0.1", d));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(() => { site.close(); });
beforeEach(() => { page = "<ul><li>Old notice</li></ul>"; status = 200; flicker = false; sent = []; cookie = ""; db = new Db(":memory:"); engine = new Engine(db, { allowPrivate: true, confirmDelayMs: 5, sender: async (_c, m) => { sent.push(m); } }); app = createApp(db, engine); db.insert("channels", { name: "t", config: JSON.stringify({ type: "webhook", url: base + "/hook" }) }); });
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) { const r = await app.request("http://localhost/api" + path, { method, headers: { host: "localhost", cookie, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); const c = r.headers.get("set-cookie"); if (c) cookie = c.split(";")[0]; const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j, headers: r.headers }; }
const add = async (over: Partial<MonitorInput> = {}) => (await call("POST", "/monitors", { ...EMPTY, name: "Site", url: base + "/", ...over })).body;

describe("checking", () => {
  it("stays quiet until something real changes, then reports it once", async () => {
    const m = await add();
    expect(await engine.check(m.id)).toBe(false);
    page = '<ul><li><a href="/exam.pdf">Exam form: last date 15 June 2099</a></li><li>Old notice</li></ul>';
    expect(await engine.check(m.id)).toBe(true);
    expect(await engine.check(m.id)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toContain(base + "/exam.pdf");
    const c = (await call("GET", "/changes")).body;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ summary: "Exam form: last date 15 June 2099", added: 1, removed: 0, read: false });
  });
  it("ignores parts that differ on every visit", async () => { flicker = true; const m = await add(); expect(await engine.check(m.id)).toBe(false); page += "<p>Real news</p>"; expect(await engine.check(m.id)).toBe(true); expect(sent[0].body).not.toContain("Ad "); });
  it("alerts only for chosen words", async () => { const m = await add({ mode: "keywords", keywords: "result, admit card" }); page = "<p>Holiday list</p>"; expect(await engine.check(m.id)).toBe(false); page += "<p>Admit Card is out</p>"; expect(await engine.check(m.id)).toBe(true); expect((await call("GET", `/changes?monitor=${m.id}`)).body).toHaveLength(2); });
  it("follows a price down past a limit, once", async () => {
    page = "<b id=p>₹1,299</b>"; const m = await add({ mode: "number", selector: "#p", numberRule: "below", numberValue: 1000 });
    page = "<b id=p>₹1,099</b>"; expect(await engine.check(m.id)).toBe(false);
    page = "<b id=p>₹949</b>"; expect(await engine.check(m.id)).toBe(true); expect(sent[0].body).toContain("1,099 became 949");
    page = "<b id=p>₹899</b>"; expect(await engine.check(m.id)).toBe(false);
  });
  it("reports trouble after three failures and again when it works", async () => { const m = await add(); status = 503; for (let i = 0; i < 5; i++) await engine.check(m.id); expect(sent.map((s) => s.kind)).toEqual(["error"]); status = 200; await engine.check(m.id); expect(sent.map((s) => s.kind)).toEqual(["error", "recovered"]); });
  it("does not lose the old text when the page breaks for a while", async () => { const m = await add(); status = 500; await engine.check(m.id); status = 200; page += "<p>Fresh</p>"; expect(await engine.check(m.id)).toBe(true); });
  it("notices a replaced file", async () => { const m = await add({ url: base + "/file.pdf" }); status = 201; expect(await engine.check(m.id)).toBe(true); });
});

describe("deadlines", () => {
  it("collects, reminds once a step, and forgets withdrawn dates", async () => {
    const soon = new Date(Date.now() + 3 * 864e5), d = `${soon.getDate()}/${soon.getMonth() + 1}/${soon.getFullYear()}`;
    page = `<p>Last date to apply: ${d}</p>`; const m = await add();
    await engine.remind(); await engine.remind();
    expect(sent.map((s) => s.title)).toEqual(["Deadline in 3 days: Site"]);
    await engine.remind(new Date(Date.now() + 2 * 864e5));
    expect(sent[1].title).toBe("Deadline tomorrow: Site");
    const key = (await call("GET", "/session")).body.feedKey, cal = await call("GET", `/deadlines.ics?key=${key}`);
    expect(cal.body).toContain("SUMMARY:Deadline: Site"); expect((await call("GET", "/deadlines.ics?key=x")).status).toBe(404);
    page = "<p>Nothing</p>"; await engine.check(m.id); expect((await call("GET", "/deadlines")).body).toEqual([]);
  });
});

describe("fetching", () => {
  it("follows redirects, decodes text and limits unpacked size", async () => { expect((await fetchPage(base + "/move", { allowPrivate: true })).url).toBe(base + "/"); expect((await fetchPage(base + "/latin", { allowPrivate: true })).body).toContain("café"); await expect(fetchPage(base + "/bomb", { allowPrivate: true })).rejects.toThrow(/larger than/); });
  it("refuses private addresses by default", async () => { for (const u of [base, base.replace("127.0.0.1", "localhost"), "http://169.254.169.254/"]) await expect(fetchPage(u)).rejects.toThrow(/private network/); });
});

describe("the API", () => {
  it("needs the password when one is set", async () => { app = createApp(db, engine, { password: "open sesame" }); expect((await call("GET", "/monitors")).status).toBe(401); expect((await call("POST", "/login", { password: "no" })).status).toBe(401); expect((await call("POST", "/login", { password: "open sesame" })).status).toBe(200); expect((await call("GET", "/monitors")).status).toBe(200); });
  it("blocks other sites", async () => expect((await call("POST", "/monitors", EMPTY, { origin: "https://evil.example" })).status).toBe(403));
  it("explains bad input", async () => { expect((await call("POST", "/monitors", { ...EMPTY, url: "ftp://x.y" })).body.error).toMatch(/web address/); expect((await call("POST", "/monitors", { ...EMPTY, url: "x.org", mode: "keywords" })).body.error).toMatch(/one word/); });
  it("previews and points out unstable lines", async () => { flicker = true; const p = (await call("POST", "/preview", { ...EMPTY, url: base })).body; expect(p.lines[0]).toBe("Old notice"); expect(p.unstable[0]).toMatch(/^Ad \d+x/); });
  it("serves the picker without the page's own scripts", async () => { page = `<p onclick="steal()">Hi</p><script>steal()</script><a href="javascript:steal()">x</a>`; const r = await call("GET", `/pick?url=${encodeURIComponent(base)}`); expect(r.body).not.toContain("steal"); expect(r.headers.get("content-security-policy")).toContain("sandbox allow-scripts;"); });
  it("keeps the bot token secret", async () => { const token = "123456:ABCDEFGHIJKLMNOPQRSTUVWX"; await call("POST", "/channels", { name: "T", type: "telegram", token, chatId: "42" }); const t = (await call("GET", "/channels")).body[1]; expect(t.token).toBe("saved"); await call("PUT", `/channels/${t.id}`, { ...t, name: "New" }); expect(engine.channels()[1]).toMatchObject({ name: "New", token }); });
  it("exports and imports without duplicates", async () => { await add(); const e = (await call("GET", "/export")).body; expect((await call("POST", "/import", [...e, { ...e[0], url: "https://new.example/" }])).body).toEqual({ added: 1 }); });
});
