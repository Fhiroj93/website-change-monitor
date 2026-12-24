import nodemailer, { type Transporter } from "nodemailer";
import type { Channel } from "../shared/types.js";

export interface Message { title: string; body: string; url: string; kind: "change" | "error" | "recovered" | "deadline" | "test"; data?: unknown }
export const mailReady = () => !!(process.env.SMTP_HOST && process.env.MAIL_FROM);
let transport: Transporter | undefined;

async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, { method: "POST", signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  if (!res.ok) throw new Error(`it answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 160)}`);
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function send(c: Channel, m: Message): Promise<void> {
  try {
    switch (c.type) {
      case "email": {
        if (!mailReady()) throw new Error("email isn't set up on the server. Add the SMTP settings");
        const port = Number(process.env.SMTP_PORT) || 587;
        transport ??= nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, connectionTimeout: 15_000, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined });
        await transport.sendMail({ from: { name: "Website Change Monitor", address: process.env.MAIL_FROM! }, to: c.to, subject: cut(m.title.replace(/[\r\n]+/g, " "), 180), text: `${m.body}\n\n${m.url}` });
        break;
      }
      case "telegram": await post(`https://api.telegram.org/bot${encodeURIComponent(c.token).replace(/%3A/i, ":")}/sendMessage`, { chat_id: c.chatId, parse_mode: "HTML", link_preview_options: { is_disabled: true }, text: `<b>${html(cut(m.title, 200))}</b>\n${html(cut(m.body, 3000))}\n${html(m.url)}` }); break;
      // Pages can contain @everyone, so mentions are switched off.
      case "discord": await post(c.url, { content: cut(`**${m.title}**\n${m.body}\n<${m.url}>`, 1900), allowed_mentions: { parse: [] } }); break;
      case "slack": await post(c.url, { text: `*${cut(m.title, 200)}*\n${cut(m.body, 3000)}\n${m.url}`.replace(/&/g, "&amp;").replace(/<(?=[!@#])/g, "&lt;"), unfurl_links: false }); break;
      case "ntfy": { const u = new URL(c.url), topic = u.pathname.slice(1); await post(u.origin, { topic, title: cut(m.title, 200), message: cut(m.body, 3000), click: m.url, tags: [{ change: "pencil2", error: "warning", recovered: "white_check_mark", deadline: "alarm_clock", test: "wave" }[m.kind]] }); break; }
      case "webhook": await post(c.url, { event: m.kind, title: m.title, message: m.body, url: m.url, data: m.data ?? null, sentAt: new Date().toISOString() }); break;
    }
  } catch (e) { throw new Error(`${c.name} couldn't be reached: ${(e as Error).message}`); }
}
