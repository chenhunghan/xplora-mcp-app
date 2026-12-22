/**
 * Rate limits, the PIN lockout and the owner's settings. Methods await nothing
 * but storage, so a Durable Object's input gates make each one atomic.
 */

/** The subset of DurableObjectStorage used here, so tests can pass a Map. */
export interface VaultStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

export interface Settings {
  /** Sending messages and changing silent times are refused until the owner allows them */
  writes: boolean;
}

export type Limited = { ok: true } | { ok: false; retryAfterMs: number };
export type PinAttempt = { ok: true; at: number } | { ok: false; retryAfterMs: number };

const PIN = { perClient: { limit: 5, windowMs: 15 * 60_000 }, all: { limit: 20, windowMs: 86_400_000 } };

export class Vault {
  constructor(
    private storage: VaultStorage,
    private now: () => number = Date.now,
  ) {}

  async settings(): Promise<Settings> {
    return { writes: false, ...(await this.storage.get<Partial<Settings>>("settings")) };
  }

  async saveSettings(s: Settings): Promise<void> {
    await this.storage.put("settings", s);
  }

  async rateLimit(bucket: string, limit: number, windowMs: number): Promise<Limited> {
    const room = await this.peek(bucket, limit, windowMs);
    if (room.ok) await this.hit(bucket, this.now(), windowMs);
    return room;
  }

  private async hit(bucket: string, at: number, windowMs: number): Promise<void> {
    const key = `rate:${bucket}`;
    const hits = ((await this.storage.get<number[]>(key)) ?? []).filter((t) => at - t < windowMs);
    hits.push(at);
    await this.storage.put(key, hits);
  }

  /** Whether the bucket has room, without using it. */
  private async peek(bucket: string, limit: number, windowMs: number): Promise<Limited> {
    const now = this.now();
    const hits = ((await this.storage.get<number[]>(`rate:${bucket}`)) ?? []).filter((t) => now - t < windowMs);
    return hits.length >= limit ? { ok: false, retryAfterMs: windowMs - (now - hits[0]!) } : { ok: true };
  }

  /**
   * Counts a try of the PIN before it's compared, so tries sent together can't
   * all slip under the lockout; `pinCorrect` takes a right one back. `pinTag`
   * names the current OWNER_PIN (an HMAC, never the PIN): setting a new PIN
   * clears the lockout.
   */
  async pinAttempt(client: string, pinTag: string): Promise<PinAttempt> {
    if ((await this.storage.get<string>("pin-tag")) !== pinTag) {
      for (const key of (await this.storage.list({ prefix: "rate:pin" })).keys()) await this.storage.delete(key);
      await this.storage.put("pin-tag", pinTag);
    }
    const buckets = [
      { bucket: "pin", ...PIN.all },
      { bucket: `pin:${client}`, ...PIN.perClient },
    ];
    for (const { bucket, limit, windowMs } of buckets) {
      const room = await this.peek(bucket, limit, windowMs);
      if (!room.ok) return room;
    }
    const at = this.now();
    for (const { bucket, windowMs } of buckets) await this.hit(bucket, at, windowMs);
    return { ok: true, at };
  }

  async pinCorrect(client: string, at: number): Promise<void> {
    for (const bucket of ["pin", `pin:${client}`]) {
      const hits = (await this.storage.get<number[]>(`rate:${bucket}`)) ?? [];
      const i = hits.indexOf(at);
      if (i === -1) continue;
      hits.splice(i, 1);
      await this.storage.put(`rate:${bucket}`, hits);
    }
  }
}
