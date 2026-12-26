# Website Change Monitor

**Stop reloading that page. Get told when an exam notice, job post, price, result or policy really changes, and see the deadlines hidden in it.**

**[Try it online](https://website-change-monitor-ten.vercel.app)**. It checks your pages while it is open and saves everything in your browser. To be told day and night, run your own copy as described below.

Runs on your own computer or server. No account, no page limit, no monthly fee.

![Changes, marked up like a proofread text](docs/changes.png)

## What it does

- **Choose a part by clicking.** Point at the notice list or the price on the real page. No code needed.
- **Shows exactly what changed,** marked up like a proofread text, with links to new documents.
- **Few false alarms.** It ignores visitor counters, clocks and reordered items, looks at a page twice before telling you, and points out parts that change on every visit.
- **Finds deadlines.** Dates next to words like "last date", "closing date" or "exam" are collected, with reminders 3 days and 1 day before. Subscribe from Google Calendar, Outlook or Apple Calendar.
- **Alerts your way:** any change, only certain words ("admit card"), or a number crossing a limit ("price below 1,000").
- **Tells you anywhere:** Telegram, email, phone push (ntfy), Discord, Slack, webhooks, RSS.
- **Speaks up when it can't see.** If a page breaks or blocks visits, you hear about it, and again when it works.
- **Optional AI summary** of each change, with your own Gemini, OpenAI-compatible or Ollama model.

![Choosing a part of the page](docs/picker.png)

## Run it

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
npm install
npm run build
npm start
```

Open http://localhost:4100. It checks pages while it is running, so an always-on machine is best.

**Docker:** set `PASSWORD` in `.env`, then `docker compose up -d`.

**Development:** `npm run dev`, then http://localhost:5173.

### The online version

`npm run build:online` makes a version for hosts without a disk, such as Vercel. The same server code then runs in a service worker in the visitor's browser, with SQLite compiled to WebAssembly. One small function, `api/page.ts`, loads the watched pages, because browsers may not read other websites. `vercel.json` has the settings, so importing the repository is enough.

### Put it on a server

1. Set `PASSWORD`, `PUBLIC_URL=https://your-address` and `TRUST_PROXY=true` in `.env`.
2. Put HTTPS in front, for example with [Caddy](https://caddyserver.com): `reverse_proxy localhost:4100`.

The app refuses to accept outside connections without a password. All settings are in [`.env.example`](.env.example).

### Pages built with JavaScript

If the preview shows almost no text, tick **Open in a real browser** under More options. This uses the Chrome installed on the machine. The Docker image doesn't include Chrome.

## Webhook format

```json
{
  "event": "change",
  "title": "State University changed",
  "message": "Exam fee payment: last date 8 January 2027",
  "url": "https://example.edu/notices",
  "data": { "monitor": { "id": 1, "name": "State University" }, "added": ["..."], "removed": [], "links": [{ "text": "...", "url": "..." }] },
  "sentAt": "2026-12-24T05:30:00.000Z"
}
```

`event` is `change`, `deadline`, `error`, `recovered` or `test`.

## How it works

```
server/fetcher.ts    Loads pages. Refuses private network addresses, limits size and time.
server/extract.ts    Turns a page into one line per visible block.
server/compare.ts    Compares lines, then words. Ignores noise and moved lines.
server/deadlines.ts  Finds dates that come with a reason to act.
server/engine.ts     Schedules checks, confirms changes, sends notifications.
web/                 React interface.
tests/               npm test
```

To detect deadlines in another language, add its words to `CUES` in [`server/deadlines.ts`](server/deadlines.ts) with a test.

## Good manners

Watching a page is like visiting it. Keep intervals reasonable: hourly is plenty for most notices. The app never checks one site twice at the same moment, slows down after errors, and gives up its visit if a site says no. It identifies itself honestly and doesn't bypass logins, captchas or blocks. Check a site's terms before you watch it.

## Limits

- Pages behind a login can't be watched.
- For PDFs and other files it notices a new version but doesn't show what changed inside.
- Date detection is automatic and can miss or misread a date. Confirm important ones on the page.

## License

[MIT](LICENSE)
