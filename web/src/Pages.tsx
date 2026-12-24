import { useState } from "react";
import { INTERVALS, type Change, type Deadline, type Monitor } from "../../shared/types";
import { ago, api, dayText, daysLeft, inDays, useAction, useData } from "./lib";
import Proof from "./Proof";

const Empty = () => <div className="empty"><h1>Which page do you keep reloading?</h1><p>Exam notices, job boards, prices, results, policies. Add it once and hear about it only when something real changes.</p><a className="button primary" href="#/new">Watch a page</a></div>;
export function Home() {
  const mons = useData<Monitor[]>("/monitors", 30_000), changes = useData<Change[]>("/changes", 30_000), dates = useData<Deadline[]>("/deadlines"), [more, setMore] = useState<Change[]>([]), a = useAction();
  const err = mons.error || changes.error;
  if (err) return <p className="error">{err}</p>;
  if (!mons.data || !changes.data) return null;
  if (!mons.data.length) return <Empty />;
  const list = [...changes.data, ...more.filter((x) => x.id < (changes.data!.at(-1)?.id ?? 0))], unread = list.some((c) => !c.read), bad = mons.data.filter((m) => m.failures >= 3 && !m.paused), soon = (dates.data ?? []).filter((d) => !d.dismissed).slice(0, 6);
  return <div className="split"><section>
    <div className="head"><h1>What changed</h1>{unread && <button onClick={() => a.run("", async () => { await api("/changes/read", "POST", {}); changes.load(); setMore((m) => m.map((x) => ({ ...x, read: true }))); })}>Mark all as read</button>}</div>
    {bad.length > 0 && <p className="warn">{bad.length === 1 ? <><a href={`#/page/${bad[0].id}`}>{bad[0].name}</a> can&rsquo;t be checked: {bad[0].error}.</> : <><a href="#/pages">{bad.length} pages</a> can&rsquo;t be checked right now.</>}</p>}
    {list.map((c) => <Proof key={c.id} c={c} />)}
    {!list.length && <p className="quiet">Nothing has changed yet. {mons.data.length === 1 ? "Your page is" : `Your ${mons.data.length} pages are`} being checked.</p>}
    {list.length >= 30 && list.length % 30 === 0 && <button disabled={!!a.busy} onClick={() => a.run("Loading", async () => setMore([...more, ...(await api<Change[]>(`/changes?before=${list.at(-1)!.id}`))]))}>Show older</button>}
  </section><aside><h2>Coming up</h2>{soon.length ? <ul className="soon">{soon.map((d) => <li key={d.id}><b className={daysLeft(d.date) <= 3 ? "urgent" : ""}>{inDays(daysLeft(d.date))}</b><span>{d.label}: <a href={`#/page/${d.monitorId}`}>{d.monitorName}</a><small>{dayText(d.date)}</small></span></li>)}</ul> : <p className="quiet">Dates such as &ldquo;last date to apply&rdquo; on your pages appear here.</p>}{soon.length > 0 && <a href="#/deadlines">All dates</a>}</aside></div>;
}
export function List() {
  const { data, error, load } = useData<Monitor[]>("/monitors", 20_000), [q, setQ] = useState(""), [tag, setTag] = useState(""), a = useAction();
  if (error) return <p className="error">{error}</p>;
  if (!data) return null;
  if (!data.length) return <Empty />;
  const tags = [...new Set(data.map((m) => m.tag).filter(Boolean))].sort(), rows = data.filter((m) => (!tag || m.tag === tag) && `${m.name} ${m.url}`.toLowerCase().includes(q.toLowerCase()));
  return <><div className="head"><h1>Watched pages</h1><a className="button primary" href="#/new">Watch a page</a></div>
    <div className="tools">{tags.length > 0 && <div className="seg" role="group" aria-label="Label"><button aria-pressed={!tag} onClick={() => setTag("")}>All</button>{tags.map((t) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(t)}>{t}</button>)}</div>}<input type="search" aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>{a.error && <p className="error">{a.error}</p>}
    <ul className="pages">{rows.map((m) => <li key={m.id}><div><a href={`#/page/${m.id}`}>{m.name}</a>{m.unread > 0 && <span className="badge">{m.unread} new</span>}<small>{m.url}</small></div><div className={m.error ? "state bad" : "state"}>{m.paused ? "Paused" : m.error ? m.error : m.mode === "number" && m.lastNumber !== null ? `Now ${m.lastNumber.toLocaleString()}` : m.lastChangedAt ? `Changed ${ago(m.lastChangedAt)}` : "No changes yet"}<small>Checked {ago(m.lastCheckedAt)}</small></div><button disabled={!!a.busy} onClick={() => a.run(String(m.id), async () => { await api(`/monitors/${m.id}/check`, "POST"); await load(); })}>{a.busy === String(m.id) ? "Checking…" : "Check now"}</button></li>)}</ul>{!rows.length && <p className="quiet">Nothing matches.</p>}</>;
}
export function Page({ id }: { id: number }) {
  const m = useData<Monitor & { text: string }>(`/monitors/${id}`), c = useData<Change[]>(`/changes?monitor=${id}`), a = useAction(), [said, setSaid] = useState("");
  if (m.error) return <p className="error">{m.error}</p>;
  if (!m.data || !c.data) return null;
  const d = m.data;
  return <><div className="head"><div><h1>{d.name}</h1><p><a href={d.url} target="_blank" rel="noreferrer">{d.url}</a></p></div><div className="acts"><button className="primary" disabled={!!a.busy} onClick={() => a.run("Checking…", async () => { const r = await api<{ changed: boolean; monitor: Monitor }>(`/monitors/${id}/check`, "POST"); await Promise.all([m.load(), c.load()]); setSaid(r.monitor.error ? "" : r.changed ? "Something changed." : "Nothing new."); })}>{a.busy || "Check now"}</button>{d.unread > 0 && <button onClick={() => a.run("", async () => { await api("/changes/read", "POST", { monitor: id }); m.load(); c.load(); })}>Mark as read</button>}<a className="button" href={`#/edit/${id}`}>Edit</a></div></div>
    {a.error && <p className="error">{a.error}</p>}{said && <p role="status" className="found">{said}</p>}{d.error && <p className="warn">{d.error}. Trying again automatically.</p>}
    <p className="facts">{d.paused ? "Paused. " : `${INTERVALS.find((i) => i[0] === d.intervalMinutes)?.[1] ?? `Every ${d.intervalMinutes} minutes`}. `}Checked {ago(d.lastCheckedAt)}. {d.mode === "keywords" ? `Alerts on: ${d.keywords}. ` : d.mode === "number" ? `Number now: ${d.lastNumber?.toLocaleString() ?? "none"}. ` : ""}{d.muted && "Notifications are off. "}</p>
    <div className="split"><section><h2>History</h2>{c.data.map((x, i) => <Proof key={x.id} c={x} single open={i === 0} />)}{!c.data.length && <p className="quiet">No changes since you started watching.</p>}</section><aside><h2>The page now</h2><div className="sheet scroll">{d.text.split("\n").slice(0, 300).map((l, i) => <p key={i}>{l}</p>)}</div></aside></div></>;
}
export function Deadlines({ feedKey }: { feedKey: string }) {
  const { data, error, load } = useData<Deadline[]>("/deadlines"), a = useAction();
  if (error) return <p className="error">{error}</p>;
  if (!data) return null;
  const live = data.filter((d) => !d.dismissed), gone = data.filter((d) => d.dismissed), row = (d: Deadline) => <li key={d.id}><b className={!d.dismissed && daysLeft(d.date) <= 3 ? "urgent" : ""}>{inDays(daysLeft(d.date))}<small>{dayText(d.date)}</small></b><div><strong>{d.label}</strong>: <a href={`#/page/${d.monitorId}`}>{d.monitorName}</a><small>{d.context}</small></div><button className="text" onClick={() => a.run("", async () => { await api(`/deadlines/${d.id}`, "POST", { dismissed: !d.dismissed }); load(); })}>{d.dismissed ? "Bring back" : "Dismiss"}</button></li>;
  return <><div className="head"><h1>Dates on your pages</h1><a className="button" href={`/api/deadlines.ics?key=${feedKey}`}>Calendar file</a></div><p className="facts">Found automatically next to words like &ldquo;last date&rdquo;, &ldquo;exam&rdquo; or &ldquo;expires&rdquo;. Always confirm an important date on the page itself.</p>{a.error && <p className="error">{a.error}</p>}{live.length ? <ul className="dates">{live.map(row)}</ul> : <p className="quiet">No upcoming dates found.</p>}{gone.length > 0 && <details><summary>Dismissed ({gone.length})</summary><ul className="dates">{gone.map(row)}</ul></details>}</>;
}
