/**
 * School mode "until 15:00" and an alarm that rings once. Xplora only knows
 * weekly ones, so these are added as weekly and removed when they're over.
 * Lives in the Durable Object, whose alarm is the only thing on this server
 * that runs without being asked, and only while there's one to remove.
 */
import type { Answer } from "./account.js";
import type { VaultStorage } from "./vault.js";
import type { OperationName } from "./xplora/operations.js";
import { children } from "./xplora/read.js";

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

/** What became of those that were there */
export type Ended = Answer & {
  /** The end of one that isn't on the watch but can still come: Xplora never answered when it was added */
  mayCome?: number;
  /** How many were ended before a new one was tried; missing when it didn't get that far */
  ended?: number;
};

const MIN = 60_000;
const PREFIX = "temporary:";
/** After this many failures, the last one repeats. Each asks Xplora at most twice. */
const AGAIN = [5 * MIN, 15 * MIN, 60 * MIN, 6 * 60 * MIN];
/** Six days of trying. Not six days since it was over: a computer that was off that long has only begun to try. */
const TRIES = 28;

/** It's kept, so that the settings say so, and tried again when something else is due or the child's are ended. */
export const givenUp = (t: Temporary): boolean => t.tries >= TRIES;

export class Temporaries {
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private storage: VaultStorage,
    private request: (name: OperationName, variables: Record<string, unknown>, latest?: boolean) => Promise<Answer>,
    /** Has `due` called at this time, or not at all, instead of any earlier wish */
    private wake: (at: number | null) => Promise<void>,
    private now: () => number = Date.now,
  ) {}

  async list(uid?: string, kind?: TemporaryKind): Promise<Temporary[]> {
    return [...(await this.all()).values()].filter((t) => (!uid || t.uid === uid) && (!kind || t.kind === kind));
  }

  /** One at a time, from the look to the last answer: what's still being added isn't on the watch yet. */
  private alone<T>(step: () => Promise<T>): Promise<T> {
    const done = this.last.then(step);
    this.last = done.catch(() => undefined);
    return done;
  }

  add(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number): Promise<Answer> {
    return this.alone(() => this.addNow(kind, uid, variables, until));
  }

  /**
   * Ends a child's, then adds this one: if only the first works, the watch can
   * be used, and isn't silent for longer than was asked. The other way round
   * also needs Xplora to take two that overlap, which was never seen. One that
   * can't be ended is in the way, also when it's over: it comes back every week,
   * and the new one might stay on the watch just the same.
   */
  replace(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number): Promise<Ended> {
    return this.alone(async () => {
      const before = await this.endNow(uid, kind);
      if (!before.ok) return before;
      return { ...(await this.addNow(kind, uid, variables, until)), ended: Number(before.data), ...(before.mayCome && { mayCome: before.mayCome }) };
    });
  }

  private async addNow(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number): Promise<Answer> {
    // It can have waited for others, each as long as Xplora took
    if (until <= this.now()) return { ok: false, message: "That time is over by now, because Xplora took so long." };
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
  end(uid: string, kind: TemporaryKind): Promise<Ended> {
    return this.alone(() => this.endNow(uid, kind));
  }

  private async endNow(uid: string, kind: TemporaryKind): Promise<Ended> {
    let removed = 0;
    let mayCome: number | undefined;
    let failed: Extract<Answer, { ok: false }> | undefined;
    for (const [key, t] of await this.all()) {
      if (t.uid !== uid || t.kind !== kind) continue;
      const a = await this.remove(key, t);
      if (!a.ok) failed = { ...a, maybeDone: a.maybeDone || failed?.maybeDone };
      else if (a.data) removed += 1;
      else mayCome = Math.max(mayCome ?? 0, t.until);
    }
    await this.schedule();
    if (failed) return { ...failed, maybeDone: failed.maybeDone || removed > 0 };
    return { ok: true, data: removed, userId: "", ...(mayCome && { mayCome }) };
  }

  /** Removes what's over. */
  due(): Promise<void> {
    return this.alone(() => this.dueNow());
  }

  private async dueNow(): Promise<void> {
    for (const [key, t] of await this.all()) {
      if (t.next > this.now()) continue;
      const a = await this.remove(key, t);
      if (a.ok) continue;
      // Not counted while no login has this child, however long that is: the next one that does can take it off
      const [tries, wait] = a.needsSetup ? [t.tries, AGAIN.at(-1)!] : [t.tries + 1, AGAIN[Math.min(t.tries, AGAIN.length - 1)]!];
      await this.storage.put(key, { ...t, tries, next: this.now() + wait });
    }
    await this.schedule();
  }

  private all(): Promise<Map<string, Temporary>> {
    return this.storage.list<Temporary>({ prefix: PREFIX });
  }

  private async schedule(): Promise<void> {
    const times = [...(await this.all()).values()].filter((t) => !givenUp(t)).map((t) => t.next);
    await this.wake(times.length ? Math.min(...times) : null);
  }

  /**
   * Looks before it removes, so trying again can't hit anything else. Without
   * an id it goes by the time and days, and can't tell the family's own one at
   * just those from this. `data` is 0 when it isn't there but can still come.
   */
  private async remove(key: string, t: Temporary): Promise<Answer> {
    const { list, remove, id, start } = KINDS[t.kind];
    const now = await this.request(list, { uid: t.uid }, true);
    // It only looked
    if (!now.ok) return { ...now, maybeDone: false };
    if (!Array.isArray(now.data)) return { ok: false, message: "Xplora didn't say what's on the watch." };
    const known = new Set([...(await this.all()).values()].map((o) => o.id));
    const found = (now.data as Record<string, unknown>[]).find((x) => (t.id ? String(x["id"]) === t.id : !known.has(String(x["id"])) && Number(x[start]) === t.start && x["weekRepeat"] === t.weekRepeat));
    if (!found && !t.id && t.until > this.now()) return { ok: true, data: 0, userId: now.userId };
    if (found) {
      if (!t.id) {
        // From now on it's this one, for the settings too
        t.id = String(found["id"]);
        await this.storage.put(key, t);
      }
      const a = await this.request(remove, { [id]: found["id"] });
      if (!a.ok) return a;
      if (!a.data && a.data !== 0) return { ok: false, message: "Xplora didn't confirm it.", maybeDone: true };
    } else {
      // For a child that this login doesn't have, Xplora's list is empty too
      const kids = await this.request("devices", {}, true);
      if (!kids.ok) return { ...kids, maybeDone: false };
      if (kids.userId !== now.userId) return { ok: false, message: "The Xplora login changed in the middle of it." };
      if (!children(kids.data).some((c) => c.uid === t.uid)) return { ok: false, message: "This login doesn't have that watch.", needsSetup: true };
    }
    await this.storage.delete(key);
    return { ok: true, data: 1, userId: now.userId };
  }
}
