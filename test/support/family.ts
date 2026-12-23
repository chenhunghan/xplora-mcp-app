import { createHash } from "node:crypto";
import { XploraAccount } from "../../src/account.js";
import { Sealer } from "../../src/crypto.js";
import { Temporaries } from "../../src/temporary.js";
import { Vault } from "../../src/vault.js";
import { XploraApi, type Login } from "../../src/xplora/api.js";
import { EMAIL, PASSWORD, TIME_ZONE, XploraEmulator } from "../emulator/xplora.js";
import { MemoryStorage } from "./memory-storage.js";

export const login = (password = PASSWORD): Login => ({ email: EMAIL, passwordMd5: createHash("md5").update(password).digest("hex"), timeZone: TIME_ZONE });

/** An account over the emulated Xplora; `restart` is what a Durable Object keeps when it's evicted. */
export function family(clock: { now: number } = { now: Date.now() }) {
  const now = () => clock.now;
  const xplora = new XploraEmulator(now);
  const storage = new MemoryStorage();
  const sealer = new Sealer("a".repeat(64));
  const vault = new Vault(storage, now);
  const start = () => new XploraAccount(storage, vault, sealer, new XploraApi(xplora.fetcher, now), now);
  const account = start();
  /** When the Durable Object's alarm would go off */
  const alarm: { at?: number } = {};
  const temporaries = new Temporaries(storage, (...a) => account.request(...a), async (at) => void (at === null ? delete alarm.at : (alarm.at = at)), now);
  return { clock, xplora, storage, sealer, vault, account, temporaries, alarm, restart: start };
}
