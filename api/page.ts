import { FetchError, fetchPage } from "../server/fetcher.js";

/**
 * Loads one public page for the online version. The browser can't do this itself.
 * It keeps nothing, sends no cookies, and refuses private networks (see server/fetcher.ts).
 */
const MAX_TEXT = 3_000_000, PER_MINUTE = 40;
const seen = new Map<string, { n: number; until: number }>();
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "cache-control": "no-store" } });

function tooMany(ip: string) {
  const now = Date.now(), h = seen.get(ip);
  if (seen.size > 5000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
  if (!h || h.until < now) { seen.set(ip, { n: 1, until: now + 60_000 }); return false; }
  return ++h.n > PER_MINUTE;
}
async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Not found" }, 404);
  // Only this site's own pages may use it. Other sites' scripts can't change these headers.
  const origin = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  if (!origin || URL.parse(origin)?.host !== req.headers.get("host") || (site && site !== "same-origin")) return json({ error: "Not allowed" }, 403);
  if (tooMany(req.headers.get("x-real-ip") ?? "unknown")) return json({ error: "Too many checks in one minute. Wait a moment" }, 429);
  const d = (await req.json().catch(() => null)) as { url?: unknown; etag?: unknown; modified?: unknown } | null;
  if (typeof d?.url !== "string" || d.url.length > 2000 || !URL.canParse(d.url)) return json({ error: "Enter a web address" }, 400);
  const header = (v: unknown) => (typeof v === "string" && v.length < 300 && /^[\x20-\x7e]+$/.test(v) ? v : undefined);
  try {
    const p = await fetchPage(d.url, { etag: header(d.etag), modified: header(d.modified), timeoutMs: 20_000 });
    if (p.body.length > MAX_TEXT) return json({ error: "This page is too large for the online version" }, 400);
    return json(p);
  } catch (e) { if (e instanceof FetchError) return json({ error: e.message }, 400); console.error(e); return json({ error: "The page couldn't be loaded" }, 500); }
}
export default { fetch: handle };
