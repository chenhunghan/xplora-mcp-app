import { describe, expect, it } from "vitest";
import { Sealer } from "../src/crypto.js";
import { vaultOf, type Env } from "../src/env.js";
import worker from "../src/index.js";
import { handleMedia, mediaLink, mediaType } from "../src/media.js";
import { handleSetup, readLogin } from "../src/setup.js";
import { Vault } from "../src/vault.js";
import { MemoryStorage } from "./support/memory-storage.js";

const ORIGIN = "https://xplora.example.workers.dev";
const PIN = "246810";

/** An Env whose one Durable Object is a vault in memory. */
function testEnv(clock = { now: Date.now() }, pin = PIN) {
  const vault = Object.assign(new Vault(new MemoryStorage(), () => clock.now), { loginInfo: async () => null });
  const VAULT = { jurisdiction: () => VAULT, idFromName: (n: string) => n, get: () => vault };
  const env = { OWNER_PIN: pin, TOKEN_ENCRYPTION_KEY: "a".repeat(64), VAULT, OAUTH_PROVIDER: { listUserGrants: async () => ({ items: [] }) } };
  return env as unknown as Env;
}

const post = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/setup`, { method: "POST", headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.7", ...headers }, body: new URLSearchParams(fields) });

describe("the PIN", () => {
  const tryPin = async (env: Env, pin: string, ip = "203.0.113.7") => (await handleSetup(post({ action: "pin", pin }, { "CF-Connecting-IP": ip }), env)).text();

  it("locks an address out after five wrong tries, even for the right PIN, and lets it back in later", async () => {
    const clock = { now: Date.now() };
    const env = testEnv(clock);
    for (let i = 0; i < 5; i++) expect(await tryPin(env, "000000")).toContain("isn&#39;t right");
    expect(await tryPin(env, PIN)).toContain("Too many wrong PINs");
    expect(await tryPin(env, PIN, "198.51.100.1")).toContain("No Xplora account yet");
    clock.now += 15 * 60_000 + 1;
    expect(await tryPin(env, PIN)).toContain("No Xplora account yet");
  });

  it("locks everyone out after twenty wrong tries in a day, until a new one is set", async () => {
    const env = testEnv();
    for (let i = 0; i < 20; i++) await tryPin(env, "000000", `203.0.113.${i}`);
    expect(await tryPin(env, PIN, "198.51.100.1")).toContain("Too many wrong PINs");
    env.OWNER_PIN = "135791";
    expect(await tryPin(env, "135791", "198.51.100.1")).toContain("No Xplora account yet");
  });

  it("has to be set, and long enough", async () => {
    for (const pin of ["", "1234"]) expect((await handleSetup(new Request(`${ORIGIN}/setup`), testEnv(undefined, pin))).status).toBe(503);
  });

  it("isn't taken from another site's form", async () => {
    const res = await handleSetup(post({ action: "pin", pin: PIN }, { Origin: "https://evil.example" }), testEnv());
    expect([await res.text(), res.headers.get("Set-Cookie")]).toEqual([expect.stringContaining("own page"), null]);
  });

  it("opens setup with a cookie only this server gets, over HTTPS", async () => {
    const res = await handleSetup(post({ action: "pin", pin: PIN }), testEnv());
    expect(res.headers.get("Set-Cookie")).toMatch(/^xplora_setup=\S+; HttpOnly; Secure; SameSite=Strict; Path=\/setup; Max-Age=900$/);
  });
});

describe("automatic updates", () => {
  const setup = async (off?: string) => (await handleSetup(post({ action: "pin", pin: PIN }), Object.assign(testEnv(), { UPDATES_OFF: off }))).text();

  it("are offered on setup only while the copy lacks the update job", async () => {
    expect(await setup()).not.toContain("Automatic updates");
    expect(await setup("")).not.toContain("Automatic updates");
    const link = /href="(https:\/\/github\.com\/[^"]+)"/.exec(await setup("someone/my-copy#main"))![1]!.replaceAll("&#39;", "'").replaceAll("&amp;", "&");
    expect(new URL(link).pathname).toBe("/someone/my-copy/new/main");
    expect(new URL(link).searchParams.get("value")).toContain("scripts/merge-wrangler.mjs");
  });

  it("are explained when the build couldn't tell the repository", async () => {
    expect(await setup("unknown")).toContain("docs/update-xplora-mcp-app.yml");
  });
});

describe("what's stored", () => {
  const stored = (jurisdiction: (where: string) => unknown) => {
    const anywhere = { jurisdiction, idFromName: (n: string) => n, get: (n: string) => `${n}, anywhere` };
    return () => vaultOf({ VAULT: anywhere } as unknown as Env) as unknown as string;
  };

  it("stays in the EU", () => {
    expect(stored((where) => ({ idFromName: (n: string) => n, get: (n: string) => `${n}, ${where}` }))()).toBe("owner, eu");
  });

  it("goes elsewhere only in the local runtime, never because Cloudflare refused", () => {
    const refuse = (message: string) => () => {
      throw new Error(message);
    };
    expect(stored(refuse("Jurisdiction restrictions are not implemented in workerd."))()).toBe("owner, anywhere");
    expect(stored(refuse("Jurisdictions aren't available on this plan."))).toThrow("this plan");
  });
});

it("moves plain HTTP to HTTPS before anything is answered", async () => {
  const ctx = {} as ExecutionContext;
  const res = await worker.fetch(new Request(`${ORIGIN.replace("https", "http")}/setup?a=1`) as never, testEnv() as never, ctx);
  expect([res.status, res.headers.get("Location")]).toEqual([308, `${ORIGIN}/setup?a=1`]);
});

describe("the login form", () => {
  const form = (account: string, password = "secret", timeZone = "Europe/Helsinki") => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ account, password, timeZone })) f.set(k, v);
    return readLogin(f);
  };

  it("takes an email or a phone number", () => {
    expect(form(" me@example.com ")).toEqual({ email: "me@example.com", passwordMd5: "5ebe2294ecd0e0f08eab7690d2a6ee69", timeZone: "Europe/Helsinki" });
    expect(form("+358 40 123 4567")).toMatchObject({ countryCode: "358", phone: "401234567" });
  });

  it("says what's wrong", () => {
    expect([form("0401234567"), form("+358401234567"), form("me@example.com", ""), form("me@example.com", "x", "Mars")]).toEqual([
      expect.stringContaining("country code"),
      expect.stringContaining("country code"),
      expect.stringContaining("password"),
      expect.stringContaining("time zone"),
    ]);
  });
});

describe("media links", () => {
  const sealer = new Sealer("a".repeat(64));
  const open = async (url: string, data: unknown) => handleMedia(new Request(url), sealer, async () => ({ ok: true, data, userId: "me" }));

  it("serve only files that are what they claim, never a page", async () => {
    const link = await mediaLink(sealer, ORIGIN, "kid-1", "m1", "photo");
    expect((await open(link, Buffer.from("ffd8ffe0", "hex").toString("base64"))).headers.get("Content-Type")).toBe("image/jpeg");
    expect((await open(link, Buffer.from("<script>alert(1)</script>").toString("base64"))).status).toBe(404);
    expect(mediaType("")).toBeNull();
  });

  it("stop working after ten minutes", async () => {
    const old = `${ORIGIN}/media/${await sealer.seal("media", { uid: "kid-1", msgId: "m1", kind: "photo", until: Date.now() - 1 })}`;
    expect((await open(old, "")).status).toBe(410);
  });

  it("can't be made from another sealed value", async () => {
    const other = `${ORIGIN}/media/${await sealer.seal("setup-session", { uid: "kid-1", msgId: "m1", kind: "photo", until: Date.now() + 1000 })}`;
    expect((await open(other, "")).status).toBe(404);
  });
});
