import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { XploraVault } from "./vault-do.js";

export interface Env {
  /** The owner's PIN: asked before an app is connected and on the setup page */
  OWNER_PIN?: string;
  /**
   * Optional: seals the Xplora login at rest (`openssl rand -hex 32`, Worker
   * secret). Without it the Worker generates a key once and keeps it.
   */
  TOKEN_ENCRYPTION_KEY?: string;
  /** Set by the build while a deployed copy has no update workflow: "owner/repo#branch", or "unknown" */
  UPDATES_OFF?: string;
  VAULT: DurableObjectNamespace<XploraVault>;
  /** The OAuth provider's clients and grants */
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
}

/** Stores and runs only inside the EU. */
function inEu(vaults: Env["VAULT"]): Env["VAULT"] {
  try {
    return vaults.jurisdiction("eu");
  } catch (err) {
    // Only the local runtime says this. Any other failure has to stay one: carrying on would store the data anywhere.
    if (err instanceof Error && err.message === "Jurisdiction restrictions are not implemented in workerd.") return vaults;
    throw err;
  }
}

/** Never change where these are on a deployed server: the same name elsewhere is a new, empty Durable Object. */
function durable(env: Env, name: string) {
  const vaults = inEu(env.VAULT);
  return vaults.get(vaults.idFromName(name));
}

export const vaultOf = (env: Env) => durable(env, "owner");

let generatedKey: Promise<string> | undefined;

/** TOKEN_ENCRYPTION_KEY when it's set, else one generated on first use and kept in its own Durable Object. */
export function encryptionKey(env: Env): Promise<string> {
  const secret = env.TOKEN_ENCRYPTION_KEY?.trim();
  if (secret) return Promise.resolve(secret);
  generatedKey ??= durable(env, "keyring")
    .generatedKey()
    .catch((err: unknown) => {
      generatedKey = undefined;
      throw err;
    });
  return generatedKey;
}
