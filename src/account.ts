/**
 * The one Xplora sign-in of this server, shared by every connected assistant.
 * Lives in the Durable Object. Xplora blocks addresses and accounts that sign
 * in or ask too often, so a sign-in is reused until it ends (about 35 days),
 * answers are reused briefly, requests that ask the same thing together share
 * one, and nothing runs unless somebody asks.
 */
import { UnsealError, type Sealer } from "./crypto.js";
import type { Vault, VaultStorage } from "./vault.js";
import { XploraError, type Login, type Session, type XploraApi } from "./xplora/api.js";
import { operation, type OperationName } from "./xplora/operations.js";

/** Xplora support named 3,000 requests an hour as the point where it blocks. */
const REQUESTS = { limit: 300, windowMs: 3_600_000 };
const SIGN_INS = { limit: 8, windowMs: 86_400_000 };
/** Sign in again this long before the token ends */
const EXPIRY_MARGIN_MS = 3_600_000;
/** A second click on "Log in" can come this long after the first one was done */
const SECOND_CLICK_MS = 10_000;

/** Errors travel as data: class instances don't survive Durable Object RPC. */
export type Answer = { ok: true; data: unknown; userId: string } | { ok: false; message: string; needsSetup?: boolean; maybeDone?: boolean; code?: string };

export interface LoginInfo {
  account: string;
  timeZone: string;
  savedAt: number;
  /** Xplora refused it since: it isn't tried again until the owner saves it again */
  refused: boolean;
}

/** `field` is what to correct, in the login form's words. */
export type Saved = { ok: true } | { ok: false; message: string; field?: "account" | "password" };

interface StoredLogin {
  login: Login;
  savedAt: number;
  refused: boolean;
}

/** An answer and the account it's for */
interface Sent {
  data: Record<string, unknown>;
  userId: string;
}

class NeedsSetup extends Error {}

/** "someone@example.com" → "s•••@example.com", "358401234567" → "+358 •••67" */
function masked(l: Login): string {
  if (l.email) return l.email.replace(/^(.).*(@.*)$/, "$1•••$2");
  return `+${l.countryCode} •••${(l.phone ?? "").slice(-2)}`;
}

export class XploraAccount {
  private session: Session | null = null;
  private signingIn: Promise<Session> | null = null;
  private saving: { login: string; saved: Promise<Saved>; until: number } | null = null;
  private answers = new Map<string, { at: number; answer: Promise<Sent> }>();
  /** Counts saved and removed logins, so a sign-in that started before one isn't kept after it */
  private epoch = 0;
  /** Login forms and removals are numbered: a form's login isn't kept once something later took effect */
  private asked = 0;
  private inEffect = 0;

  constructor(
    private storage: VaultStorage,
    private vault: Vault,
    private sealer: Sealer,
    private api: XploraApi,
    private now: () => number = Date.now,
  ) {}

  /** Signs in once with a new login and keeps it only if that worked. A form sent twice (a double click) is one sign-in too. */
  saveLogin(login: Login): Promise<Saved> {
    const same = JSON.stringify(login);
    if (this.saving?.login === same && this.now() < this.saving.until) return this.saving.saved;
    const saving = { login: same, saved: this.signInAndSave(login, ++this.asked), until: Infinity };
    this.saving = saving;
    saving.saved.then(
      // Without an answer from Xplora, trying again can help
      (s) => (saving.until = s.ok || s.field ? this.now() + SECOND_CLICK_MS : 0),
      () => (saving.until = 0),
    );
    return saving.saved;
  }

  private async signInAndSave(login: Login, turn: number): Promise<Saved> {
    const room = await this.vault.rateLimit("sign-in", SIGN_INS.limit, SIGN_INS.windowMs);
    if (!room.ok) return { ok: false, message: "That's enough tries for today, or Xplora may block you. Try again tomorrow." };
    let session: Session;
    try {
      session = await this.api.signIn(login);
    } catch (err) {
      return { ok: false, ...(await this.explain(err, login)) };
    }
    const stored: StoredLogin = { login, savedAt: this.now(), refused: false };
    const [sealedLogin, sealedSession] = await Promise.all([this.sealer.seal("login", stored), this.sealer.seal("session", session)]);
    if (turn < this.inEffect) return { ok: false, message: "This login wasn't saved, because it was changed or removed in the meantime." };
    this.inEffect = turn;
    this.forgetInMemory();
    this.session = session;
    await Promise.all([this.storage.put("login", sealedLogin), this.storage.put("session", sealedSession)]);
    return { ok: true };
  }

  private async explain(err: unknown, login: Login): Promise<{ message: string; field?: "account" | "password" }> {
    const kind = err instanceof XploraError ? err.kind : "unreachable";
    if (kind === "slow-down") return { message: "Xplora is turning us away right now. Wait an hour or two, then try again." };
    if (kind !== "auth") return { message: "Xplora didn't answer. Try again in a few minutes." };
    switch (await this.api.checkAccount(login).catch(() => "exists" as const)) {
      case "key-refused":
        return { message: "Xplora changed something, so no password works here now. This needs an update: try again in a day or two." };
      case "unknown-account":
        return { message: login.email ? "Xplora doesn't know that email. Use the one from the Xplora app." : "Xplora doesn't know that number. Write it like +358 40 123 4567.", field: "account" };
      default:
        // A blocked account gets the same answer as a wrong password
        return { message: "Xplora didn't accept that password. Check it and try again. If you're sure it's right, wait until tomorrow.", field: "password" };
    }
  }

  async loginInfo(): Promise<LoginInfo | null> {
    const s = await this.storedLogin();
    return s && { account: masked(s.login), timeZone: s.login.timeZone, savedAt: s.savedAt, refused: s.refused };
  }

  async forgetLogin(): Promise<void> {
    this.inEffect = ++this.asked;
    this.forgetInMemory();
    this.saving = null;
    await Promise.all([this.storage.delete("login"), this.storage.delete("session"), this.storage.delete("time-zone")]);
  }

  /** Without signing in again. In a record of its own, which counts over the login's, so a sign-in that's under way can't put the old one back. */
  async setTimeZone(timeZone: string): Promise<void> {
    const sealed = await this.sealer.seal("time-zone", timeZone);
    // The login may have been removed meanwhile, and the next one starts with its own
    if (await this.storage.get("login")) await this.storage.put("time-zone", sealed);
  }

  /** `latest` skips a reused answer. */
  async request(name: OperationName, variables: Record<string, unknown> = {}, latest = false): Promise<Answer> {
    try {
      const { data, userId } = await (operation(name).acts ? this.act(name, variables) : this.read(name, variables, latest));
      return { ok: true, data: data[operation(name).field] ?? null, userId };
    } catch (err) {
      if (err instanceof NeedsSetup) return { ok: false, message: err.message, needsSetup: true };
      if (err instanceof XploraError) return { ok: false, message: err.message, maybeDone: err.maybeDone, ...(err.code && { code: err.code }) };
      return { ok: false, message: "Something went wrong talking to Xplora.", maybeDone: true };
    }
  }

  private read(name: OperationName, variables: Record<string, unknown>, latest: boolean): Promise<Sent> {
    const { freshMs = 0 } = operation(name);
    const now = this.now();
    for (const [k, v] of this.answers) if (now - v.at >= 3_600_000) this.answers.delete(k);
    const key = `${name}:${JSON.stringify(variables)}`;
    const hit = this.answers.get(key);
    if (hit && !latest && now - hit.at < freshMs) return hit.answer;
    const answer = this.send(name, variables);
    if (freshMs > 0) {
      const entry = { at: now, answer };
      this.answers.set(key, entry);
      answer.catch(() => {
        if (this.answers.get(key) === entry) this.answers.delete(key);
      });
    }
    return answer;
  }

  private async act(name: OperationName, variables: Record<string, unknown>): Promise<Sent> {
    try {
      return await this.send(name, variables);
    } finally {
      this.answers.clear();
    }
  }

  private async send(name: OperationName, variables: Record<string, unknown>): Promise<Sent> {
    const { name: operationName, query } = operation(name);
    const ask = async (s: Session): Promise<Sent> => {
      await this.spend();
      return { data: await this.api.call(s, operationName, query, variables), userId: s.userId };
    };
    const session = await this.current();
    try {
      return await ask(session);
    } catch (err) {
      // A refused token was turned away before anything was done, so this is safe for changes too
      if (!(err instanceof XploraError) || err.kind !== "auth") throw err;
      return ask(await this.replace(session));
    }
  }

  private async spend(): Promise<void> {
    const room = await this.vault.rateLimit("requests", REQUESTS.limit, REQUESTS.windowMs);
    if (!room.ok) throw new XploraError("slow-down", `This server asks Xplora at most ${REQUESTS.limit} times an hour, so Xplora doesn't block it. Try again in ${Math.ceil(room.retryAfterMs / 60_000)} minutes.`);
  }

  private async current(): Promise<Session> {
    if (this.signingIn) return this.signingIn;
    if (!this.session) {
      const { epoch } = this;
      const restored = await this.open<Session>("session");
      if (this.epoch === epoch) this.session ??= restored;
    }
    if (this.session && this.session.expiresAt - EXPIRY_MARGIN_MS > this.now()) return this.session;
    return this.signIn();
  }

  /** The session to use after Xplora refused `refused`: another request's newer one, or one new sign-in. */
  private async replace(refused: Session): Promise<Session> {
    if (this.signingIn) return this.signingIn;
    if (this.session && this.session.token !== refused.token) return this.session;
    if (this.now() - refused.signedInAt < 60_000) throw new XploraError("auth", "Xplora refused a sign-in it had just given. Try again in a few minutes.");
    return this.signIn();
  }

  private signIn(): Promise<Session> {
    if (this.signingIn) return this.signingIn;
    const mine: Promise<Session> = this.freshSession().finally(() => {
      if (this.signingIn === mine) this.signingIn = null;
    });
    return (this.signingIn = mine);
  }

  private async freshSession(): Promise<Session> {
    const { epoch } = this;
    const stored = await this.storedLogin();
    if (!stored) throw new NeedsSetup("No Xplora account is set up on this server yet.");
    if (stored.refused) throw new NeedsSetup("Xplora refused the saved login, for example because the password changed. It has to be entered again.");
    const room = await this.vault.rateLimit("sign-in", SIGN_INS.limit, SIGN_INS.windowMs);
    if (!room.ok) throw new XploraError("slow-down", "This server signed in to Xplora too many times today and waits, so Xplora doesn't block the account.");
    try {
      const session = await this.api.signIn(stored.login);
      const sealed = await this.sealer.seal("session", session);
      if (this.epoch === epoch) {
        this.session = session;
        await this.storage.put("session", sealed);
      }
      return session;
    } catch (err) {
      if (!(err instanceof XploraError) || err.kind !== "auth") throw err;
      // Trying it again and again is what gets an account blocked
      const sealed = await this.sealer.seal("login", { ...stored, refused: true });
      if (this.epoch === epoch) await this.storage.put("login", sealed);
      throw new NeedsSetup("Xplora refused the saved login, for example because the password changed. It has to be entered again.");
    }
  }

  private async storedLogin(): Promise<StoredLogin | null> {
    const [stored, timeZone] = await Promise.all([this.open<StoredLogin>("login"), this.open<string>("time-zone")]);
    return stored && timeZone ? { ...stored, login: { ...stored.login, timeZone } } : stored;
  }

  /** A record sealed under another key can't be read any more: the same as none. */
  private async open<T>(name: string): Promise<T | null> {
    const sealed = await this.storage.get<string>(name);
    if (!sealed) return null;
    try {
      return await this.sealer.open<T>(name, sealed);
    } catch (err) {
      if (err instanceof UnsealError) return null;
      throw err;
    }
  }

  private forgetInMemory(): void {
    this.epoch += 1;
    this.session = null;
    // Whoever waits for it asked before; the next one starts from what's saved now
    this.signingIn = null;
    this.answers.clear();
  }
}
