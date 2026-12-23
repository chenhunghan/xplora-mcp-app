/**
 * Runs Durable Object classes in this process, with what they rely on:
 * - one instance per name, and one process for all of them (./storage.ts);
 * - a call starts only when no other is between two storage steps. Storage
 *   answers at once here, so it's enough that each call starts in a turn of its own;
 * - arguments and answers are copies;
 * - an alarm outlives the process, runs late rather than never, and is tried again when it fails.
 */
import type { Store } from "./storage.js";

type Instance = Record<string, unknown> & { alarm?: () => unknown };
export type ObjectClass<Env> = new (ctx: DurableObjectState, env: Env) => object;

/** As on Cloudflare: six more tries, from 2 seconds, doubling */
const ALARM_RETRIES = 6;
const ALARM_RETRY_MS = 2000;
/** Timers don't count while the computer sleeps, so an alarm looks at the clock at least this often */
const LOOK_MS = 60_000;

const ownTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export class Objects<Env> {
  private store: Store;
  /** The bindings each object gets; set before start(), since they lead back here. */
  env!: Env;
  private classes: Record<string, ObjectClass<Env>>;
  private instances = new Map<string, Instance>();
  private timers = new Map<string, NodeJS.Timeout>();
  /** Objects whose alarm is running, and whether it set or removed the next one itself */
  private ringing = new Map<string, { changed: boolean }>();

  /** `classes` by name: the names are part of what's stored, so never change them. */
  constructor(store: Store, classes: Record<string, ObjectClass<Env>>) {
    this.store = store;
    this.classes = classes;
  }

  /** Alarms set before this process started; the ones that passed ring now. */
  start(): void {
    for (const object of this.store.alarms().keys()) this.arm(object);
  }

  /** The next alarm, if any. */
  nextAlarm(): number | undefined {
    const times = [...this.store.alarms().values()];
    return times.length ? Math.min(...times) : undefined;
  }

  /** Forgets what the objects have in memory, like a new deployment: they read `env` again. */
  restart(): void {
    this.instances.clear();
  }

  /** What `env` holds for a Durable Object binding. */
  namespace(className: string): DurableObjectNamespace<never> {
    const ns = {
      idFromName: (name: string) => name,
      get: (name: string) => this.stub(`${className}/${name}`),
      jurisdiction: () => ns,
    };
    return ns as unknown as DurableObjectNamespace<never>;
  }

  private stub(object: string): unknown {
    return new Proxy({}, {
      get: (_, method) =>
        // Not a promise, though it has a method for every name
        method === "then" || typeof method === "symbol"
          ? undefined
          : async (...args: unknown[]) => {
              const copies = structuredClone(args);
              await ownTurn();
              const o = this.instance(object);
              return structuredClone(await (o[method] as (...a: unknown[]) => unknown).apply(o, copies));
            },
    });
  }

  private instance(object: string): Instance {
    let o = this.instances.get(object);
    if (!o) {
      const Class = this.classes[object.slice(0, object.indexOf("/"))]!;
      o = new Class({ storage: this.storage(object), waitUntil: () => undefined } as unknown as DurableObjectState, this.env) as Instance;
      this.instances.set(object, o);
    }
    return o;
  }

  private storage(object: string) {
    const { store } = this;
    const setAlarm = (at: number | null) => {
      store.setAlarm(object, at);
      // Only once it's written: otherwise the old one, which has passed, would ring again without a pause
      const ringing = this.ringing.get(object);
      if (ringing) ringing.changed = true;
      this.arm(object);
    };
    return {
      get: async (key: string) => store.get(object, key),
      put: async (key: string, value: unknown) => store.put(object, key, value),
      delete: async (key: string) => store.delete(object, key),
      list: async (o: { prefix?: string } = {}) => store.list(object, o.prefix ?? ""),
      getAlarm: async () => {
        const ringing = this.ringing.get(object);
        return ringing && !ringing.changed ? null : (store.alarms().get(object) ?? null);
      },
      setAlarm: async (at: number | Date) => setAlarm(Number(at)),
      deleteAlarm: async () => setAlarm(null),
    };
  }

  private arm(object: string, tries = 0, notBefore = 0): void {
    clearTimeout(this.timers.get(object));
    this.timers.delete(object);
    const at = this.store.alarms().get(object);
    if (at === undefined) return;
    const wait = Math.max(at, notBefore) - Date.now();
    const timer = setTimeout(() => (wait > LOOK_MS ? this.arm(object, tries, notBefore) : void this.ring(object, tries)), Math.min(Math.max(wait, 0), LOOK_MS));
    // Whether to wait for an alarm is the server's decision (./daemon.ts)
    timer.unref();
    this.timers.set(object, timer);
  }

  private async ring(object: string, tries: number): Promise<void> {
    // The one running sets the next: arm() again when it's done
    if (this.ringing.has(object)) return;
    const state = { changed: false };
    this.ringing.set(object, state);
    let failed = false;
    try {
      await this.instance(object).alarm?.();
    } catch {
      failed = true;
    }
    this.ringing.delete(object);
    if (state.changed) return this.arm(object);
    const again = () => this.arm(object, tries + 1, Date.now() + ALARM_RETRY_MS * 2 ** Math.min(tries, ALARM_RETRIES));
    if (failed && tries < ALARM_RETRIES) return again();
    try {
      this.store.setAlarm(object, null);
    } catch {
      // The disk takes no writes. What the alarm is for isn't given up because of that.
      again();
    }
  }
}
