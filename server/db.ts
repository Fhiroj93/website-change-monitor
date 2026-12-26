import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";


/** Append new steps. Never edit a step that has been released. */
const MIGRATIONS = [`
create table monitors (id integer primary key, name text not null, url text not null, intervalMinutes integer not null, selector text not null, ignoreSelectors text not null, ignorePatterns text not null, mode text not null, keywords text not null, numberRule text not null, numberValue real,
  dayFirst integer not null, useBrowser integer not null, paused integer not null, muted integer not null, tag text not null, createdAt text not null, lastCheckedAt text, lastChangedAt text, nextCheckAt integer not null default 0, error text not null default '', failures integer not null default 0, lastNumber real,
  text text, links text not null default '[]', etag text not null default '', modified text not null default '');
create table changes (id integer primary key, monitorId integer not null references monitors(id) on delete cascade, at text not null, summary text not null, ai text not null default '', parts text not null, links text not null, added integer not null, removed integer not null, read integer not null default 0, matched integer not null default 1);
create index changes_list on changes(monitorId, id);
create table deadlines (id integer primary key, monitorId integer not null references monitors(id) on delete cascade, date text not null, label text not null, context text not null, dismissed integer not null default 0, reminded text not null default '', unique (monitorId, date, label));
create table channels (id integer primary key, name text not null, enabled integer not null default 1, config text not null);
create table settings (key text primary key, value text not null);
`];

export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;
  /** Takes the path of the file, or a database that is already open. */
  constructor(source: string | DatabaseSync) {
    if (typeof source === "string") {
      if (source !== ":memory:") mkdirSync(dirname(source), { recursive: true });
      const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite");
      this.raw = new Sqlite(source);
    } else this.raw = source;
    this.raw.exec("pragma journal_mode=wal; pragma foreign_keys=on; pragma busy_timeout=5000; pragma synchronous=full;");
    const { user_version: at } = this.raw.prepare("pragma user_version").get() as { user_version: number };
    for (let i = at; i < MIGRATIONS.length; i++) this.tx(() => { this.raw.exec(MIGRATIONS[i]); this.raw.exec(`pragma user_version=${i + 1}`); });
  }
  all<T>(sql: string, ...p: SQLInputValue[]): T[] { return this.raw.prepare(sql).all(...p).map((r) => ({ ...r })) as T[]; }
  get<T>(sql: string, ...p: SQLInputValue[]): T | undefined { const r = this.raw.prepare(sql).get(...p); return r ? ({ ...r } as T) : undefined; }
  run(sql: string, ...p: SQLInputValue[]) { return this.raw.prepare(sql).run(...p); }
  tx<T>(fn: () => T): T {
    if (this.depth) return fn();
    this.raw.exec("begin immediate");
    this.depth++;
    try { const r = fn(); this.raw.exec("commit"); return r; } catch (e) { this.raw.exec("rollback"); throw e; } finally { this.depth--; }
  }
  /** Column names come from validated schemas in this codebase, never from the request. */
  insert(table: string, row: Record<string, unknown>): number {
    const k = Object.keys(row);
    return Number(this.run(`insert into ${table} (${k.join(",")}) values (${k.map(() => "?").join(",")})`, ...k.map((c) => bind(row[c]))).lastInsertRowid);
  }
  update(table: string, id: number, row: Record<string, unknown>) {
    const k = Object.keys(row);
    if (k.length) this.run(`update ${table} set ${k.map((c) => c + "=?").join(",")} where id=?`, ...k.map((c) => bind(row[c])), id);
  }
}
const bind = (v: unknown): SQLInputValue => (typeof v === "boolean" ? Number(v) : v === undefined ? null : (v as SQLInputValue));
