import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "./styles.css";
import Edit from "./Edit";
import { api, Text, useAction, useRoute } from "./lib";
import { Deadlines, Home, List, Page } from "./Pages";
import Settings from "./Settings";
import { keepChecking, ready } from "./online";
interface Session { online: boolean; signedIn: boolean; needsPassword?: boolean; mail: boolean; ai: boolean; feedKey: string }
function Login({ done }: { done(): Promise<void> }) { const [password, set] = useState(""), a = useAction(); return <main className="login"><h1>Website Change Monitor</h1><form onSubmit={(e) => { e.preventDefault(); a.run("Signing in…", async () => { await api("/login", "POST", { password }); await done(); }); }}><Text label="Password" type="password" value={password} set={set} />{a.error && <p className="error" role="alert">{a.error}</p>}<button className="primary" disabled={!!a.busy}>Sign in</button></form></main>; }
function App() {
  const route = useRoute(), [s, setS] = useState<Session | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => { try { setS(await api<Session>("/session")); setError(""); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => { load(); addEventListener("signed-out", load); return () => removeEventListener("signed-out", load); }, [load]);
  if (error) return <main className="login"><p className="error">{error}</p><button onClick={load}>Try again</button></main>;
  if (!s) return null;
  if (!s.signedIn) return <Login done={load} />;
  const [a, b] = route.split("/"), id = Number(b);
  return <><header className="top"><a className="brand" href="#/">Website Change Monitor</a><nav aria-label="Main">{[["", "Changes"], ["pages", "Pages"], ["deadlines", "Dates"], ["settings", "Settings"]].map(([k, t]) => <a key={k} href={`#/${k}`} aria-current={a === k || (k === "pages" && ["page", "edit", "new"].includes(a)) ? "page" : undefined}>{t}</a>)}</nav>{s.needsPassword && <button className="text" onClick={async () => { await api("/logout", "POST"); load(); }}>Sign out</button>}</header>
    {s.online && <p className="online">This online version checks your pages while it is open, and saves everything in this browser only. To be told day and night, <a href="https://github.com/Fhiroj93/website-change-monitor">run your own copy for free</a>.</p>}
    <main className="wrap" key={route}>{a === "" ? <Home /> : a === "pages" ? <List /> : a === "page" && id ? <Page id={id} /> : a === "new" ? <Edit /> : a === "edit" && id ? <Edit id={id} /> : a === "deadlines" ? <Deadlines feedKey={s.feedKey} /> : a === "settings" ? <Settings online={s.online} mail={s.mail} feedKey={s.feedKey} refresh={load} /> : <p>Page not found. <a href="#/">Go to Changes</a></p>}</main></>;
}
const root = createRoot(document.getElementById("root")!);
ready().then(() => { keepChecking(); root.render(<StrictMode><App /></StrictMode>); }, (e: Error) => root.render(<main className="login"><p className="error">{e.message}</p></main>));
