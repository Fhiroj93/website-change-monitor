import type { FetchOptions, Page } from "../server/fetcher";
/** Browsers may not read other websites, so a small function on the host loads the page and passes it on. */
export class FetchError extends Error {}
export async function fetchPage(url: string, o: FetchOptions = {}): Promise<Page> {
  if (o.useBrowser) throw new FetchError("Browser mode needs your own copy of the app. The online version can't start Chrome");
  let r: Response;
  try { r = await fetch("/api/page", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url, etag: o.etag, modified: o.modified }), signal: AbortSignal.timeout(40_000) }); }
  catch { throw new FetchError("You seem to be offline"); }
  const d = (await r.json().catch(() => ({ error: "The page couldn't be loaded" }))) as Page & { error?: string };
  if (!r.ok || d.error) throw new FetchError(d.error ?? "The page couldn't be loaded");
  return d;
}
