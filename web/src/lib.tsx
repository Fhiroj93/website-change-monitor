import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch("/api" + path, { method, headers: body !== undefined || method === "POST" || method === "PUT" ? { "content-type": "application/json" } : {}, body: method === "POST" || method === "PUT" ? JSON.stringify(body ?? {}) : undefined }); } catch { throw new Error("Can't reach the server. Check that it's running."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && path !== "/login") dispatchEvent(new Event("signed-out")); throw new Error(d.error ?? "Something went wrong. Try again."); }
  return d as T;
}
export function useData<T>(path: string, everyMs = 0) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), n = useRef(0);
  const load = useCallback(async () => { const id = ++n.current; try { const d = await api<T>(path); if (id === n.current) { setData(d); setError(""); } } catch (e) { if (id === n.current) setError((e as Error).message); } }, [path]);
  useEffect(() => { addEventListener("changed", load); return () => removeEventListener("changed", load); }, [load]);
  useEffect(() => { load(); if (!everyMs) return; const t = setInterval(() => document.visibilityState === "visible" && load(), everyMs); return () => clearInterval(t); }, [load, everyMs]);
  return { data, setData, error, load };
}
export function useAction() { const [busy, setBusy] = useState(""), [error, setError] = useState(""); const run = async (label: string, fn: () => Promise<unknown>) => { setBusy(label); setError(""); try { await fn(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(""); } }; return { busy, error, run, setError }; }
export function go(to: string) { location.hash = to; }
export function useRoute() { const [h, setH] = useState(location.hash); useEffect(() => { const f = () => { setH(location.hash); scrollTo(0, 0); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []); return h.replace(/^#\/?/, ""); }
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) { const id = useId(); return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>; }
export function Text({ label, value, set, hint, area, type = "text", placeholder }: { label: string; value: string; set(v: string): void; hint?: ReactNode; area?: number; type?: string; placeholder?: string }) { return <Field label={label} hint={hint}>{(id) => (area ? <textarea id={id} rows={area} value={value} placeholder={placeholder} spellCheck={false} onChange={(e) => set(e.target.value)} /> : <input id={id} type={type} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => set(e.target.value)} />)}</Field>; }
export function Pick<T extends string>({ label, value, set, options, hint }: { label: string; value: T; set(v: T): void; options: [T, string][]; hint?: ReactNode }) { return <Field label={label} hint={hint}>{(id) => <select id={id} value={value} onChange={(e) => set(e.target.value as T)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field>; }
export const Check = ({ label, value, set }: { label: string; value: boolean; set(v: boolean): void }) => <label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />{label}</label>;
export function Sure({ children, sure, onYes, className = "" }: { children: ReactNode; sure: string; onYes(): void; className?: string }) { const [a, setA] = useState(false); return <button type="button" className={a ? "danger" : className} onBlur={() => setA(false)} onClick={() => (a ? onYes() : setA(true))}>{a ? sure : children}</button>; }
export function ago(iso: string | null): string { if (!iso) return "never"; const s = (Date.now() - +new Date(iso)) / 1000; if (s < 60) return "just now"; const [n, u] = s < 3600 ? [s / 60, "minute"] : s < 86400 ? [s / 3600, "hour"] : s < 86400 * 30 ? [s / 86400, "day"] : [s / 2592000, "month"]; const k = Math.floor(n as number); return `${k} ${u}${k === 1 ? "" : "s"} ago`; }
export const dayText = (iso: string) => new Date(iso + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long", year: "numeric" });
export const daysLeft = (iso: string) => { const t = new Date(); return Math.round((Date.parse(iso) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); };
export const inDays = (n: number) => (n <= 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);
