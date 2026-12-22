/**
 * "owner": the Xplora sign-in, settings and limits. "keyring": the generated
 * encryption key. One class for both, so there's one migration.
 */
import { DurableObject } from "cloudflare:workers";
import { XploraAccount } from "./account.js";
import { randomKeyHex, Sealer } from "./crypto.js";
import { encryptionKey, type Env } from "./env.js";
import { Vault, type Settings } from "./vault.js";
import { XploraApi, type Login } from "./xplora/api.js";
import type { OperationName } from "./xplora/operations.js";

export class XploraVault extends DurableObject<Env> {
  private vault: Vault;
  private account: XploraAccount;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.vault = new Vault(ctx.storage);
    this.account = new XploraAccount(ctx.storage, this.vault, new Sealer(() => encryptionKey(env)), new XploraApi());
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
  saveLogin(login: Login) {
    return this.account.saveLogin(login);
  }
  loginInfo() {
    return this.account.loginInfo();
  }
  forgetLogin() {
    return this.account.forgetLogin();
  }
  settings() {
    return this.vault.settings();
  }
  saveSettings(s: Settings) {
    return this.vault.saveSettings(s);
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
