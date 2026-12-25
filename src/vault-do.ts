/**
 * "owner": the Xplora sign-in and limits. "keyring": the generated
 * encryption key. One class for both, so there's one migration.
 */
import { DurableObject } from "cloudflare:workers";
import { XploraAccount } from "./account.js";
import { randomKeyHex, Sealer } from "./crypto.js";
import { encryptionKey, type Env } from "./env.js";
import { Temporaries, type TemporaryKind } from "./temporary.js";
import { Vault } from "./vault.js";
import { XploraApi, type Login } from "./xplora/api.js";
import type { OperationName } from "./xplora/operations.js";

export class XploraVault extends DurableObject<Env> {
  private vault: Vault;
  private account: XploraAccount;
  private temporaries: Temporaries;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.vault = new Vault(ctx.storage);
    this.account = new XploraAccount(ctx.storage, this.vault, new Sealer(() => encryptionKey(env)), new XploraApi());
    this.temporaries = new Temporaries(ctx.storage, (...a) => this.account.request(...a), (at) => (at === null ? ctx.storage.deleteAlarm() : ctx.storage.setAlarm(at)));
  }

  /** Only called on the "keyring" instance. */
  async generatedKey(): Promise<string> {
    let key = await this.ctx.storage.get<string>("generated-key");
    if (!key) {
      key = randomKeyHex();
      await this.ctx.storage.put("generated-key", key);
    }
    return key;
  }

  request(name: OperationName, variables?: Record<string, unknown>, latest?: boolean) {
    return this.account.request(name, variables, latest);
  }
  addTemporary(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number) {
    return this.temporaries.add(kind, uid, variables, until);
  }
  replaceTemporary(kind: TemporaryKind, uid: string, variables: Record<string, unknown>, until: number) {
    return this.temporaries.replace(kind, uid, variables, until);
  }
  endTemporary(uid: string, kind: TemporaryKind) {
    return this.temporaries.end(uid, kind);
  }
  temporary(uid?: string, kind?: TemporaryKind) {
    return this.temporaries.list(uid, kind);
  }
  override alarm() {
    return this.temporaries.due();
  }
  saveLogin(login: Login) {
    return this.account.saveLogin(login);
  }
  loginInfo() {
    return this.account.loginInfo();
  }
  setTimeZone(timeZone: string) {
    return this.account.setTimeZone(timeZone);
  }
  forgetLogin() {
    return this.account.forgetLogin();
  }
  rateLimit(bucket: string, limit: number, windowMs: number) {
    return this.vault.rateLimit(bucket, limit, windowMs);
  }
  pinAttempt(client: string, pinTag: string) {
    return this.vault.pinAttempt(client, pinTag);
  }
  pinCorrect(client: string, at: number) {
    return this.vault.pinCorrect(client, at);
  }
}
