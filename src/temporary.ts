/**
 * School mode "until 15:00" and an alarm that rings once. Xplora only knows
 * weekly ones, so these are added as weekly and removed when they're over.
 * Lives in the Durable Object, whose alarm is the only thing on this server
 * that runs without being asked, and only while there's one to remove.
 */
import type { Answer } from "./account.js";
import type { VaultStorage } from "./vault.js";
import type { OperationName } from "./xplora/operations.js";

export type TemporaryKind = "silentTime" | "alarm";

const KINDS = {
  silentTime: { list: "silentTimes", add: "addSilentTime", remove: "removeSilentTime", id: "silentId", start: "start" },
  alarm: { list: "alarms", add: "addAlarm", remove: "removeAlarm", id: "alarmId", start: "occurMin" },
} as const satisfies Record<TemporaryKind, { list: OperationName; add: OperationName; remove: OperationName; id: string; start: string }>;

export interface Temporary {
  kind: TemporaryKind;
  uid: string;
  /** Missing when Xplora's answer to adding it was lost: it's found by its time instead */
  id?: string;
  start: number;
  weekRepeat: string;
  until: number;
  /** When it's removed, or tried again */
  next: number;
  tries: number;
}

const MIN = 60_000;
const PREFIX = "temporary:";
/** After this many failures, the last one repeats. Each asks Xplora at most twice. */
const AGAIN = [5 * MIN, 15 * MIN, 60 * MIN, 6 * 60 * MIN];
/** Six days of trying. Not six days since it was over: a computer that was off that long has only begun to try. */
const TRIES = 28;

export class Temporaries {
  constructor(
    private storage: VaultStorage,
    private request: (name: OperationName, variables: Record<string, unknown>, latest?: boolean) => Promise<Answer>,
    /** Has `due` called at this time, or not at all, instead of any earlier wish */
    private wake: (at: number | null) => Promise<void>,
    private now: () => number = Date.now,
  ) {}

  async list(uid: string, kind: TemporaryKind): Promise<Temporary[]> {
    return [...(await this.all()).values()].filter((t) => t.uid === uid && t.kind === kind);
  }

  async add(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number): Promise<Answer> {
    const { add, start } = KINDS[kind];
    const key = `${PREFIX}${crypto.randomUUID()}`;
    const record: Temporary = { kind, uid, start: Number(variables[start]), weekRepeat: String(variables["weekRepeat"]), until, next: until + MIN, tries: 0 };
    // Kept first: if the answer is lost, it still gets removed
    await this.storage.put(key, record);
    await this.schedule();
    const a = await this.request(add, { uid, ...variables });
    const id = a.ok ? (a.data as { id?: unknown } | null)?.id : undefined;
    if (id) await this.storage.put(key, { ...record, id: String(id) });
    else if (a.ok ? a.data === false : !a.maybeDone) {
      await this.storage.delete(key);
      await this.schedule();
    }
    return a;
  }

  /** Removes a child's now. `data` is how many there were. */
  async end(uid: string, kind: TemporaryKind): Promise<Answer> {
    let removed = 0;
    for (const [key, t] of await this.all()) {
      if (t.uid !== uid || t.kind !== kind) continue;
      const a = await this.remove(key, t);
      if (!a.ok) return a;
      removed += 1;
    }
    await this.schedule();
    return { ok: true, data: removed, userId: "" };
  }

  /** Removes what's over. */
  async due(): Promise<void> {
    for (const [key, t] of await this.all()) {
      if (t.next > this.now()) continue;
      if ((await this.remove(key, t)).ok) continue;
      if (t.tries + 1 >= TRIES) await this.storage.delete(key);
      else await this.storage.put(key, { ...t, tries: t.tries + 1, next: this.now() + AGAIN[Math.min(t.tries, AGAIN.length - 1)]! });
    }
    await this.schedule();
  }

  private all(): Promise<Map<string, Temporary>> {
    return this.storage.list<Temporary>({ prefix: PREFIX });
  }

  private async schedule(): Promise<void> {
    const times = [...(await this.all()).values()].map((t) => t.next);
    await this.wake(times.length ? Math.min(...times) : null);
  }

  /** Looks before it removes, so trying again can't hit anything else. */
  private async remove(key: string, t: Temporary): Promise<Answer> {
    const { list, remove, id, start } = KINDS[t.kind];
    const now = await this.request(list, { uid: t.uid }, true);
    if (!now.ok) return now;
    if (!Array.isArray(now.data)) return { ok: false, message: "Xplora didn't say what's on the watch." };
    const found = (now.data as Record<string, unknown>[]).find((x) => (t.id ? String(x["id"]) === t.id : Number(x[start]) === t.start && x["weekRepeat"] === t.weekRepeat));
    if (found) {
      const a = await this.request(remove, { [id]: found["id"] });
      if (!a.ok) return a;
      if (!a.data && a.data !== 0) return { ok: false, message: "Xplora didn't confirm it.", maybeDone: true };
    }
    await this.storage.delete(key);
    return { ok: true, data: 1, userId: now.userId };
  }
}
