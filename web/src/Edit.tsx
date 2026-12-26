import { useEffect, useRef, useState } from "react";
import { EMPTY, INTERVALS, type Monitor, type MonitorInput } from "../../shared/types";
import { api, Check, dayText, Field, go, Pick, Sure, Text, useAction, useData } from "./lib";

interface Preview { title: string; lines: string[]; total: number; number: number | null; unstable: string[]; deadlines: { date: string; label: string; context: string }[]; needsBrowser: boolean }
const PRESETS: { name: string; hint: string; set: Partial<MonitorInput> }[] = [
  { name: "Notices and announcements", hint: "Exams, jobs, results, tenders", set: { mode: "any", intervalMinutes: 60, tag: "Notices" } },
  { name: "A price", hint: "Tell me when it drops", set: { mode: "number", numberRule: "below", intervalMinutes: 180, tag: "Prices" } },
  { name: "Back in stock", hint: "Look for words like \u201cadd to cart\u201d", set: { mode: "keywords", keywords: "in stock, add to cart, available, buy now", intervalMinutes: 30, tag: "Stock" } },
  { name: "Terms or policies", hint: "Any edit, checked daily", set: { mode: "any", intervalMinutes: 1440, tag: "Policies" } },
];

export default function Edit({ id }: { id?: number }) {
  const { data, error } = useData<Monitor>(id ? `/monitors/${id}` : "/session");
  if (error) return <p className="error">{error}</p>;
  if (!data) return null;
  return <Form start={id ? data : EMPTY} id={id} />;
}
function Form({ start, id }: { start: MonitorInput; id?: number }) {
  const [m, setM] = useState<MonitorInput>(() => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, start[k as keyof MonitorInput]])) as unknown as MonitorInput);
  const [p, setP] = useState<Preview | null>(null), [picking, setPicking] = useState(false), a = useAction();
  const set = <K extends keyof MonitorInput>(k: K) => (v: MonitorInput[K]) => setM((x) => ({ ...x, [k]: v }));
  const look = (x = m) => a.run("Loading the page twice to see what stays the same…", async () => { const r = await api<Preview>("/preview", "POST", x); setP(r); if (!x.name && r.title) setM((y) => ({ ...y, name: r.title.slice(0, 100) })); });
  const save = () => a.run(id ? "Saving…" : "Taking the first reading…", async () => { const r = await api<Monitor>(id ? `/monitors/${id}` : "/monitors", id ? "PUT" : "POST", m); go(`/page/${r.id}`); });
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); if (p || id) save(); else look(); }}>
      <h1>{id ? "Edit watched page" : "Watch a page"}</h1>
      {!id && <div className="presets" role="group" aria-label="What are you waiting for?">{PRESETS.map((x) => <button type="button" key={x.name} aria-pressed={m.tag === x.set.tag} onClick={() => setM({ ...m, ...x.set })}><b>{x.name}</b><small>{x.hint}</small></button>)}</div>}
      <div className="address"><Text label="Web address" value={m.url} set={(v) => { set("url")(v); setP(null); }} placeholder="https://example.com/notices" /><button type="button" className={p || id ? "" : "primary"} disabled={!m.url.trim() || !!a.busy} onClick={() => look()}>{p ? "Look again" : "Look at the page"}</button></div>
      {a.busy && <p role="status" className="busy">{a.busy}</p>}{a.error && <p className="error" role="alert">{a.error}</p>}
      {(p || id) && <>
        <div className="grid"><Text label="Name" value={m.name} set={set("name")} /><Field label="Check">{(fid) => <select id={fid} value={m.intervalMinutes} onChange={(e) => set("intervalMinutes")(Number(e.target.value))}>{[...new Map([...INTERVALS, ...(INTERVALS.some((i) => i[0] === m.intervalMinutes) ? [] : [[m.intervalMinutes, `Every ${m.intervalMinutes} minutes`] as [number, string]])])].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field>
          <Pick label="Tell me about" value={m.mode} set={set("mode")} options={[["any", "Any change"], ["keywords", "New text with certain words"], ["number", "A number or price"]]} />
          {m.mode === "keywords" && <Text label="Words, separated by commas" value={m.keywords} set={set("keywords")} placeholder="result, admit card" />}
          {m.mode === "number" && <><Pick label="When the number" value={m.numberRule} set={set("numberRule")} options={[["change", "changes at all"], ["below", "drops to or below"], ["above", "rises to or above"]]} />{m.numberRule !== "change" && <Field label="Amount">{(fid) => <input id={fid} inputMode="decimal" defaultValue={m.numberValue ?? ""} onChange={(e) => { const n = Number(e.target.value.replace(/,/g, "")); set("numberValue")(e.target.value.trim() && Number.isFinite(n) ? n : null); }} />}</Field>}</>}</div>
        <fieldset><legend>Part of the page</legend><p>{m.selector ? <>Watching <code>{m.selector}</code></> : "Watching the whole page. Choosing only the list or price you care about means fewer false alarms."}</p><div className="acts"><button type="button" onClick={() => setPicking(true)}>{m.selector ? "Choose another part" : "Choose a part by clicking"}</button>{m.selector && <button type="button" className="text" onClick={() => { const x = { ...m, selector: "" }; setM(x); look(x); }}>Watch the whole page</button>}</div></fieldset>
        {p && <div className="preview"><h2>What will be watched</h2>
          {m.mode === "number" && <p className="found">{p.number === null ? "No number found here. Choose the part that shows the price." : <>Number found: <b>{p.number.toLocaleString()}</b></>}</p>}
          {p.needsBrowser && !m.useBrowser && <p className="warn">Very little text was found. This page may build itself with JavaScript. Try &ldquo;Open in a real browser&rdquo; under More options.</p>}
          {p.unstable.length > 0 && <div className="warn"><p>These lines change on every visit. They are skipped automatically, or you can leave them out for good:</p><ul>{p.unstable.slice(0, 5).map((l) => <li key={l}>{l.slice(0, 120)}</li>)}</ul><button type="button" onClick={() => { const x = { ...m, ignorePatterns: [...new Set([...m.ignorePatterns.split("\n").filter(Boolean), ...p.unstable.map((l) => l.slice(0, 200))])].join("\n") }; setM(x); look(x); }}>Leave them out</button></div>}
          {p.deadlines.length > 0 && <p className="found">Dates found: {p.deadlines.slice(0, 3).map((d) => `${d.label}, ${dayText(d.date)}`).join("; ")}</p>}
          <div className="sheet scroll">{p.lines.map((l, i) => <p key={i}>{l}</p>)}{p.total > p.lines.length && <p>and {p.total - p.lines.length} more lines</p>}{!p.total && <p>No text here.</p>}</div></div>}
        <details><summary>More options</summary><div className="stack"><Text label="Label" value={m.tag} set={set("tag")} placeholder="Exams" /><Text label="Leave out these parts (CSS selectors)" value={m.ignoreSelectors} set={set("ignoreSelectors")} placeholder=".ads, #sidebar" /><Text label="Leave out lines like these" area={3} value={m.ignorePatterns} set={set("ignorePatterns")} hint="One per line. Any number matches any other number. Use /…/ for a regular expression." /><Text label="CSS selector of the watched part" value={m.selector} set={set("selector")} />
          <Check label="Dates put the day first (15/06/2026)" value={m.dayFirst} set={set("dayFirst")} /><Check label="Open in a real browser, for pages built with JavaScript" value={m.useBrowser} set={set("useBrowser")} /><Check label="Record changes without notifying me" value={m.muted} set={set("muted")} />{id && <Check label="Pause checking" value={m.paused} set={set("paused")} />}</div></details>
        <div className="acts"><button className="primary" disabled={!!a.busy}>{id ? "Save changes" : "Start watching"}</button><button type="button" className="text" onClick={() => history.back()}>Cancel</button>{id && <Sure className="text right" sure="Yes, stop and delete its history" onYes={() => a.run("Deleting…", async () => { await api(`/monitors/${id}`, "DELETE"); go("/pages"); })}>Stop watching</Sure>}</div></>}
      {picking && <Picker url={m.url} browser={m.useBrowser} close={() => setPicking(false)} done={(s) => { const x = { ...m, selector: s }; setM(x); setPicking(false); look(x); }} />}
    </form>
  );
}
function Picker({ url, browser, close, done }: { url: string; browser: boolean; close(): void; done(s: string): void }) {
  const dlg = useRef<HTMLDialogElement>(null), frame = useRef<HTMLIFrameElement>(null), [hit, setHit] = useState<{ selector: string; text: string } | null>(null);
  useEffect(() => { const d = dlg.current!; d.showModal(); const f = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && e.data?.wcm === "picked" && typeof e.data.selector === "string") setHit({ selector: e.data.selector.slice(0, 500), text: String(e.data.text).slice(0, 200) }); }; addEventListener("message", f); return () => { removeEventListener("message", f); d.close(); }; }, []);
  const from = `/api/pick?url=${encodeURIComponent(url)}${browser ? "&browser=1" : ""}`, filled = useRef(false);
  // A sandboxed frame can't use the service worker, so the online version hands the page over itself.
  const fill = async () => { if (filled.current) return; filled.current = true; const html = await fetch(from).then((r) => r.text(), () => "The page couldn't be loaded"); frame.current?.contentWindow?.postMessage({ wcm: "page", html }, "*"); };
  return <dialog ref={dlg} className="picker" aria-label="Choose a part" onCancel={(e) => { e.preventDefault(); close(); }}>
    <header><div><h2>Click the part you care about</h2><p>{hit ? hit.text || "This part has no text yet" : "Move over the page and click a list, table or price."}</p></div><div className="acts"><button type="button" disabled={!hit} onClick={() => frame.current?.contentWindow?.postMessage("wcm-wider", "*")}>Select wider</button><button type="button" className="primary" disabled={!hit} onClick={() => hit && done(hit.selector)}>Use this part</button><button type="button" onClick={close}>Cancel</button></div></header>
    <iframe ref={frame} title="The page" sandbox="allow-scripts" src={import.meta.env.MODE === "online" ? "/online/picker.html" : from} onLoad={import.meta.env.MODE === "online" ? fill : undefined} /></dialog>;
}
