/// <reference lib="webworker" />
import initSqlJs from "sql.js";
import { createApp } from "../server/app";
import { Db } from "../server/db";
import { Engine } from "../server/engine";
import { fetchPage } from "./fetcher";
import { BrowserSqlite } from "./sqlite";
import { load, save } from "./storage";

/**
 * The online version has no server of its own. The same server code runs here, in a service worker of the visitor's
 * browser, and the list of pages and changes is saved in that browser. Only api/page.ts runs on the host.
 */
declare const self: ServiceWorkerGlobalScope;
interface Running { raw: BrowserSqlite; db: Db; engine: Engine; app: ReturnType<typeof createApp> }
let running: Promise<Running> | null = null, saving: Promise<unknown> = Promise.resolve();

async function start(data?: Uint8Array | null): Promise<Running> {
  const lib = await initSqlJs({ locateFile: () => "/online/sql-wasm.wasm" });
  const raw = new BrowserSqlite(lib, data === undefined ? await load() : data), db = new Db(raw as never);
  const engine = new Engine(db, { fetcher: fetchPage, confirmDelayMs: 3000 });
  return { raw, db, engine, app: createApp(db, engine, { online: true }) };
}
const get = () => (running ??= start().catch((e) => { running = null; throw e; }));
const store = (r: Running) => { if (r.raw.dirty) { const d = r.raw.export(); saving = saving.catch(() => {}).then(() => save(d)); } return saving; };
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "cache-control": "no-store" } });

async function answer(req: Request, path: string): Promise<Response> {
  let r = await get();
  if (path === "/api/online/backup") return new Response(new Blob([r.raw.export() as Uint8Array<ArrayBuffer>]), { headers: { "content-type": "application/vnd.sqlite3", "content-disposition": `attachment; filename="watched-pages-${new Date().toISOString().slice(0, 10)}.db"` } });
  if (path === "/api/online/restore" && req.method === "POST") {
    const d = new Uint8Array(await req.arrayBuffer()); let next: Running;
    try { if (new TextDecoder().decode(d.subarray(0, 15)) !== "SQLite format 3") throw new Error(); next = await start(d); next.db.get("select count(*) from monitors"); } catch { return json({ error: "That isn't a backup from this app" }, 400); }
    running = Promise.resolve(next); r = next; r.raw.dirty = true; await store(r); return json({ ok: true });
  }
  // The open page asks for this every half minute. A browser stops a worker that nobody talks to, so it can't use its own clock.
  if (path === "/api/online/tick" && req.method === "POST") { const changed = await r.engine.due(3); await store(r); return json({ changed }); }
  const res = await r.app.fetch(req);
  await store(r);
  return res;
}
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => { if (e.data === "claim") e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin === location.origin && u.pathname.startsWith("/api/")) e.respondWith(answer(e.request, u.pathname).catch((x) => { console.error(x); return json({ error: `The app couldn't do this in your browser: ${(x as Error).message}` }, 500); }));
});
