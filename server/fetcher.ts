import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import zlib from "node:zlib";
import type { Readable } from "node:stream";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, bits, "ipv6");
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  if (/^::ffff:/i.test(ip)) return false;
  const v = isIP(ip);
  return v !== 0 && !blocked.check(ip, v === 4 ? "ipv4" : "ipv6");
}
const PRIVATE = "This address is on a private network. Set ALLOW_PRIVATE_NETWORKS=true on the server to allow it";
/** Checks the address that is really connected to, so DNS can't change in between. */
const guarded: LookupFunction = (host, opts, cb) => dnsLookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err, "", 4);
  if (!list.length || list.some((a) => !isPublicAddress(a.address))) return cb(new Error(PRIVATE), "", 4);
  if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, l: typeof list) => void)(null, list); else cb(null, list[0].address, list[0].family);
});

export class FetchError extends Error {}
export interface Page { url: string; status: number; type: string; body: string; etag: string; modified: string; notModified: boolean }
export interface FetchOptions { allowPrivate?: boolean; etag?: string; modified?: string; timeoutMs?: number; useBrowser?: boolean }
const MAX = 8 * 1024 * 1024;
const AGENT = process.env.USER_AGENT || "Mozilla/5.0 (compatible; WebsiteChangeMonitor/1.0)";

function once(url: URL, o: FetchOptions): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((ok, no) => {
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (!o.allowPrivate && isIP(literal) && !isPublicAddress(literal)) return no(new FetchError(PRIVATE));
    const req = (url.protocol === "https:" ? https : http).request(url, { lookup: o.allowPrivate ? undefined : guarded, headers: { "user-agent": AGENT, accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", "accept-language": "en,*;q=0.5", "accept-encoding": "gzip, br, deflate", ...(o.etag ? { "if-none-match": o.etag } : {}), ...(o.modified ? { "if-modified-since": o.modified } : {}) } }, (res) => {
      const enc = res.headers["content-encoding"];
      let s: Readable = res;
      if (enc === "gzip" || enc === "x-gzip") s = res.pipe(zlib.createGunzip()); else if (enc === "br") s = res.pipe(zlib.createBrotliDecompress()); else if (enc === "deflate") s = res.pipe(zlib.createInflate());
      const chunks: Buffer[] = []; let size = 0;
      // The limit applies after unpacking, so a tiny file can't expand without end.
      s.on("data", (c: Buffer) => { size += c.length; if (size <= MAX) { chunks.push(c); return; } clearTimeout(timer); no(new FetchError("The page is larger than 8 MB")); s.destroy(); req.destroy(); });
      s.on("end", () => { clearTimeout(timer); ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }); });
      s.on("error", no); res.on("error", no);
    });
    const timer = setTimeout(() => req.destroy(new FetchError("The site took too long to answer")), o.timeoutMs ?? 25_000);
    req.on("error", (e) => { clearTimeout(timer); no(e); });
    req.end();
  });
}

function decode(body: Buffer, type: string): string {
  const name = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 3000).toString("latin1"))?.[1] ?? "utf-8";
  try { return new TextDecoder(name).decode(body); } catch { return new TextDecoder().decode(body); }
}
function explain(e: Error & { code?: string }): string {
  if (e instanceof FetchError || e.message === PRIVATE) return e.message;
  if (e.code === "ENOTFOUND" || e.code === "EAI_AGAIN") return "The site's address couldn't be found. Check the spelling";
  if (e.code === "ECONNREFUSED" || e.code === "ECONNRESET") return "The site refused the connection";
  if (/CERT|SSL|TLS|certificate/i.test(e.code + e.message)) return "The site's security certificate isn't valid";
  return `The page couldn't be loaded (${e.code ?? e.message})`;
}

export async function fetchPage(raw: string, o: FetchOptions = {}): Promise<Page> {
  if (o.useBrowser) return withBrowser(raw, o);
  let url = new URL(raw);
  try {
    for (let hop = 0; hop < 8; hop++) {
      if (!/^https?:$/.test(url.protocol)) throw new FetchError("Only http and https addresses can be watched");
      const r = await once(url, o);
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) { url = new URL(r.headers.location, url); continue; }
      const type = String(r.headers["content-type"] ?? ""), base = { url: url.href, status: r.status, type, etag: String(r.headers.etag ?? ""), modified: String(r.headers["last-modified"] ?? "") };
      if (r.status === 304) return { ...base, body: "", notModified: true };
      const text = /text|json|xml|html|javascript/i.test(type) || (!type && !r.body.includes(0));
      // Files such as PDFs are watched as a whole: a new version has a new fingerprint.
      const body = text ? decode(r.body, type) : `File of type ${type.split(";")[0] || "unknown"}\nSize: ${r.body.length.toLocaleString("en")} bytes\nFingerprint: ${createHash("sha256").update(r.body).digest("hex").slice(0, 16)}`;
      checkStatus(r.status, body);
      return { ...base, type: text ? type : "text/plain", body, notModified: false };
    }
    throw new FetchError("The page keeps redirecting");
  } catch (e) { throw new FetchError(explain(e as Error)); }
}
function checkStatus(status: number, body: string) {
  if (/<title>\s*(?:just a moment|attention required|access denied|are you a robot)/i.test(body)) throw new FetchError("The site is blocking automated visits");
  if (status === 404 || status === 410) throw new FetchError(`The page no longer exists (${status})`);
  if (status === 401 || status === 403) throw new FetchError(`The site doesn't allow access to this page (${status})`);
  if (status === 429) throw new FetchError("The site says it's visited too often (429). Choose a longer interval");
  if (status >= 400) throw new FetchError(`The site answered with an error (${status})`);
}

/** Optional. Needs playwright-core and a Chrome or Chromium on the server. */
async function withBrowser(raw: string, o: FetchOptions): Promise<Page> {
  let chromium: (typeof import("playwright-core"))["chromium"];
  const name = "playwright-core";
  try { ({ chromium } = await import(name)); } catch { throw new FetchError("Browser mode isn't installed. Run npm install playwright-core on the server"); }
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }).catch(() => { throw new FetchError("Chrome couldn't start. Install it or set CHROME_PATH"); });
  try {
    const page = await browser.newPage({ userAgent: AGENT });
    await page.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (["image", "media", "font"].includes(route.request().resourceType())) return route.abort();
      if (!o.allowPrivate && /^https?:$/.test(u.protocol)) {
        const ok = await new Promise<boolean>((r) => dnsLookup(u.hostname.replace(/^\[|\]$/g, ""), { all: true }, (e, l) => r(!e && l.length > 0 && l.every((a) => isPublicAddress(a.address)))));
        if (!ok) return route.abort();
      }
      return route.continue();
    });
    const res = await page.goto(raw, { waitUntil: "domcontentloaded", timeout: o.timeoutMs ?? 40_000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const body = await page.content(), status = res?.status() ?? 200;
    checkStatus(status, body);
    return { url: page.url(), status, type: "text/html", body, etag: "", modified: "", notModified: false };
  } catch (e) { throw e instanceof FetchError ? e : new FetchError(`The page couldn't be loaded in Chrome (${(e as Error).message.split("\n")[0]})`); }
  finally { await browser.close(); }
}
