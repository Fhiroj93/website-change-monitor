import { useState } from "react";
import type { Change } from "../../shared/types";
import { ago } from "./lib";
/** A change shown the way a proofreader would mark it up. */
export default function Proof({ c, single, open = false }: { c: Change; single?: boolean; open?: boolean }) {
  const [all, setAll] = useState(open);
  const parts = all ? c.parts : c.parts.filter((p) => p.kind !== "same" && p.kind !== "gap").slice(0, 4), more = c.parts.some((p) => p.kind === "same") || c.parts.filter((p) => p.kind !== "same" && p.kind !== "gap").length > 4;
  return (
    <article className={c.read ? "proof" : "proof new"}>
      <header>{!single && <h3><a href={`#/page/${c.monitorId}`}>{c.monitorName}</a></h3>}<p><time dateTime={c.at} title={new Date(c.at).toLocaleString()}>{ago(c.at)}</time>{!c.matched && ", didn't match your alert rule"} <a href={c.url} target="_blank" rel="noreferrer">Open page</a></p></header>
      {c.ai && <p className="ai">{c.ai}</p>}
      <div className="sheet">{parts.map((p, i) => p.kind === "gap" ? <hr key={i} /> : <p key={i} className={p.words ? "edited" : p.kind}>{p.words ? p.words.map((w, j) => (w.mark === "added" ? <ins key={j}>{w.text}</ins> : w.mark === "removed" ? <del key={j}>{w.text}</del> : w.text)) : p.kind === "added" ? <ins>{p.text}</ins> : p.kind === "removed" ? <del>{p.text}</del> : p.text}</p>)}</div>
      {c.links.length > 0 && <ul className="newlinks">{c.links.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer">{l.text}</a></li>)}</ul>}
      {more && <button className="text" onClick={() => setAll(!all)}>{all ? "Show less" : "Show with surrounding text"}</button>}
    </article>
  );
}
