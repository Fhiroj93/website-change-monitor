import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { Db } from "./db.js";
import { Engine } from "./engine.js";

if (existsSync(".env")) process.loadEnvFile(".env");
// Assigning it makes Node pick up a time zone that came from the .env file.
if (process.env.TZ) process.env.TZ = `${process.env.TZ}`;
const env = process.env, host = env.HOST || "127.0.0.1", port = Number(env.PORT) || 4100;
if (!env.PASSWORD && !["127.0.0.1", "localhost", "::1"].includes(host) && env.I_HAVE_MY_OWN_LOGIN !== "true") {
  console.error("Not starting: HOST lets other computers connect, but no PASSWORD is set.\nSet PASSWORD in .env, or I_HAVE_MY_OWN_LOGIN=true if something in front already protects it.");
  process.exit(1);
}
const db = new Db(resolve(env.DATABASE_PATH || "data/monitor.db"));
const engine = new Engine(db, { allowPrivate: env.ALLOW_PRIVATE_NETWORKS === "true" });
const app = createApp(db, engine, { password: env.PASSWORD, trustProxy: env.TRUST_PROXY === "true", secure: env.PUBLIC_URL?.startsWith("https:") });
const web = [join(dirname(fileURLToPath(import.meta.url)), "../web"), resolve("dist/web")].find((p) => existsSync(join(p, "index.html")));
if (web) { const index = readFileSync(join(web, "index.html"), "utf8"); app.use("/assets/*", async (c, next) => { await next(); if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable"); }); app.use("*", serveStatic({ root: web })); app.get("*", (c) => c.html(index)); }
engine.start();
const server = serve({ fetch: app.fetch, port, hostname: host }, () => console.log(`Website Change Monitor is running at http://localhost:${port}`));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { engine.stop(); server.close(() => { db.raw.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); });
