import { expect, it } from "vitest";
import { Sealer } from "../src/crypto.js";
import { encryptionKey, type Env } from "../src/env.js";

it("asks for the encryption key again after it couldn't be had, and only once for calls made together", async () => {
  let asked = 0;
  const sealer = new Sealer(async () => {
    asked += 1;
    if (asked === 1) throw new Error("Durable Object reset because its code was updated.");
    return "a".repeat(64);
  });
  const both = () => Promise.allSettled([sealer.seal("login", 1), sealer.seal("session", 2)]);
  expect((await both()).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(asked).toBe(1);
  expect((await both()).map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  expect(await sealer.open("login", await sealer.seal("login", "kept"))).toBe("kept");
  expect(asked).toBe(2);
});

it("gives the encryption key to the next request when the one that asked first is gone before it came", async () => {
  let loads = 0;
  // Cloudflare never settles what a request waited for once it has ended
  const keyring = { generatedKey: () => (++loads === 1 ? new Promise<string>(() => {}) : Promise.resolve("ab".repeat(32))) };
  const vaults = { jurisdiction: () => vaults, idFromName: (name: string) => name, get: () => keyring };
  const env = { VAULT: vaults } as unknown as Env;
  void encryptionKey(env);
  expect(await encryptionKey(env)).toBe("ab".repeat(32));
  // Once it's there, it's kept
  await encryptionKey(env);
  expect(loads).toBe(2);
});
