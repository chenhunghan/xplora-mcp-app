/**
 * What the Durable Objects keep, in one SQLite file. Only one process has it
 * open: the lock is held until that process ends, however it ends.
 */
import { existsSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";

export class InUseError extends Error {}

/** Not imported at the top: older Node versions don't have it, and some that do print a warning when it loads. */
function sqlite(): typeof import("node:sqlite") {
  const warn = process.emitWarning;
  process.emitWarning = () => undefined;
  try {
    const found = process.getBuiltinModule?.("node:sqlite");
    if (found) return found;
  } finally {
    process.emitWarning = warn;
  }
  throw new Error(`It needs Node.js 22.18 or newer, and this is ${process.version}. Get the newest from https://nodejs.org.`);
}

export class Store {
  private db: DatabaseSync;

  /** Throws InUseError while another process has the file. */
  constructor(file: string) {
    this.db = new (sqlite().DatabaseSync)(file);
    try {
      // What's deleted is gone at once, also from the journal beside the file
      this.db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = TRUNCATE; PRAGMA secure_delete = ON; BEGIN EXCLUSIVE; COMMIT");
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kv (object TEXT, key TEXT, value BLOB NOT NULL, PRIMARY KEY (object, key)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS alarms (object TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
      `);
    } catch (err) {
      this.db.close();
      if (/locked|busy/i.test(String(err))) throw new InUseError();
      throw err;
    }
  }

  get(object: string, key: string): unknown {
    const row = this.db.prepare("SELECT value FROM kv WHERE object = ? AND key = ?").get(object, key);
    return row && deserialize(row["value"] as Uint8Array);
  }
  put(object: string, key: string, value: unknown): void {
    this.db.prepare("INSERT OR REPLACE INTO kv VALUES (?, ?, ?)").run(object, key, serialize(value));
  }
  delete(object: string, key: string): boolean {
    return this.db.prepare("DELETE FROM kv WHERE object = ? AND key = ?").run(object, key).changes > 0;
  }
  list(object: string, prefix: string): Map<string, unknown> {
    const rows = this.db.prepare("SELECT key, value FROM kv WHERE object = ? AND substr(key, 1, length(?)) = ? ORDER BY key").all(object, prefix, prefix);
    return new Map(rows.map((r) => [r["key"] as string, deserialize(r["value"] as Uint8Array)]));
  }

  alarms(): Map<string, number> {
    return new Map(this.db.prepare("SELECT object, at FROM alarms").all().map((r) => [r["object"] as string, r["at"] as number]));
  }
  setAlarm(object: string, at: number | null): void {
    if (at === null) this.db.prepare("DELETE FROM alarms WHERE object = ?").run(object);
    else this.db.prepare("INSERT OR REPLACE INTO alarms VALUES (?, ?)").run(object, at);
  }

  /** Forgets everything. The file stays, so no other process can slip in with the old data. */
  clear(): void {
    this.db.exec("DELETE FROM kv; DELETE FROM alarms");
  }

  close(): void {
    this.db.close();
  }
}

/** Whether the file isn't a database any more, so there's nothing in it to read: SQLite's CORRUPT and NOTADB. */
const isBroken = (err: unknown): boolean => [11, 26].includes(((err as { errcode?: number }).errcode ?? 0) & 0xff);

/** Forgets what a server that ended left, also after a crash. False when one is running after all. */
export function clearFile(file: string): boolean {
  if (!existsSync(file)) return true;
  try {
    const store = new Store(file);
    try {
      store.clear();
    } finally {
      store.close();
    }
  } catch (err) {
    if (err instanceof InUseError) return false;
    if (!isBroken(err)) throw err;
    // The file itself last: a server can start once it's gone, and would then have a journal of its own
    for (const suffix of ["-journal", ""]) rmSync(file + suffix, { force: true });
  }
  return true;
}
