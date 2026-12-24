export type Mode = "any" | "keywords" | "number";
export interface MonitorInput {
  name: string; url: string; intervalMinutes: number;
  /** CSS selector of the part to watch. Empty means the whole page. */
  selector: string; ignoreSelectors: string; /** One pattern per line. Matching lines are skipped. */ ignorePatterns: string;
  mode: Mode; keywords: string; numberRule: "change" | "below" | "above"; numberValue: number | null;
  dayFirst: boolean; useBrowser: boolean; paused: boolean; muted: boolean; tag: string;
}
export interface Monitor extends MonitorInput { id: number; createdAt: string; lastCheckedAt: string | null; lastChangedAt: string | null; nextCheckAt: number; error: string; failures: number; lastNumber: number | null; unread: number }
export interface Part { kind: "same" | "added" | "removed" | "gap"; text: string; /** Word level pieces for lines that were edited */ words?: { text: string; mark?: "added" | "removed" }[] }
export interface PageLink { text: string; url: string }
export interface Change { id: number; monitorId: number; monitorName: string; url: string; at: string; summary: string; ai: string; parts: Part[]; links: PageLink[]; added: number; removed: number; read: boolean; matched: boolean }
export interface Deadline { id: number; monitorId: number; monitorName: string; url: string; date: string; label: string; context: string; dismissed: boolean }
export type Channel = { id: number; name: string; enabled: boolean } & ({ type: "email"; to: string } | { type: "telegram"; token: string; chatId: string } | { type: "discord" | "slack" | "webhook"; url: string } | { type: "ntfy"; url: string });
export const INTERVALS: [number, string][] = [[5, "Every 5 minutes"], [15, "Every 15 minutes"], [30, "Every 30 minutes"], [60, "Every hour"], [180, "Every 3 hours"], [360, "Every 6 hours"], [720, "Twice a day"], [1440, "Once a day"], [10080, "Once a week"]];
export const EMPTY: MonitorInput = { name: "", url: "", intervalMinutes: 60, selector: "", ignoreSelectors: "", ignorePatterns: "", mode: "any", keywords: "", numberRule: "change", numberValue: null, dayFirst: true, useBrowser: false, paused: false, muted: false, tag: "" };
