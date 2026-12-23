import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Account } from "./server.js";
import type { XploraVault } from "./vault-do.js";

export interface Env {
  /** The owner's PIN: asked before an app is connected and on the setup page */
  OWNER_PIN?: string;
  /**
   * Optional: seals the Xplora login at rest (`openssl rand -hex 32`, Worker
   * secret). Without it the Worker generates a key once and keeps it.
   */
  TOKEN_ENCRYPTION_KEY?: string;
  VAULT: DurableObjectNamespace<XploraVault>;
  /** Set only by src/local/: the server runs on the owner's own computer */
  LOCAL?: true;
  /** Set by the build while a deployed copy has no update workflow: "owner/repo#branch", or "unknown" */
  UPDATES_OFF?: string;
  /** Not on the owner's own computer, where nothing signs in */
  OAUTH_PROVIDER?: OAuthHelpers;
}

/** On Cloudflare */
export interface WorkerEnv extends Env {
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

/** The same object as the tools use it; its RPC types can't express answers of unknown shape */
export const accountOf = (env: Env) => vaultOf(env) as unknown as Account;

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
