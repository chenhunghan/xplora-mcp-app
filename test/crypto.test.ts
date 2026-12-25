import { expect, it } from "vitest";
import { Sealer } from "../src/crypto.js";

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
