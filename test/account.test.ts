import { describe, expect, it } from "vitest";
import { family, login } from "./support/family.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function signedIn() {
  const f = family();
  expect(await f.account.saveLogin(login())).toEqual({ ok: true });
  return f;
}

describe("signing in to Xplora", () => {
  it("happens once and lasts over restarts", async () => {
    const { xplora, account, restart } = await signedIn();
    expect(await account.request("devices")).toMatchObject({ ok: true, userId: "parent" });
    expect(await restart().request("devices")).toMatchObject({ ok: true });
    expect(xplora.signIns).toBe(1);
  });

  it("happens again before the token ends, once for requests made together", async () => {
    const { xplora, account, clock } = await signedIn();
    clock.now += 35 * DAY - HOUR / 2;
    const answers = await Promise.all([account.request("devices"), account.request("notifications"), account.request("alarms", { uid: "kid-1" })]);
    expect(answers.every((a) => a.ok)).toBe(true);
    expect(xplora.signIns).toBe(2);
  });

  it("happens again once when Xplora ends the session early", async () => {
    const { xplora, account, clock } = await signedIn();
    clock.now += DAY;
    xplora.endSessions();
    const answers = await Promise.all([account.request("devices"), account.request("notifications")]);
    expect(answers.every((a) => a.ok)).toBe(true);
    expect(xplora.signIns).toBe(2);
  });

  it("isn't tried again after Xplora refuses the saved password", async () => {
    const { xplora, account, restart, clock } = await signedIn();
    clock.now += DAY;
    xplora.endSessions();
    xplora.password = "changed";
    expect(await account.request("devices")).toMatchObject({ ok: false, needsSetup: true });
    expect(await account.request("devices")).toMatchObject({ ok: false, needsSetup: true });
    expect(await restart().request("devices")).toMatchObject({ ok: false, needsSetup: true });
    expect(xplora.signIns).toBe(2);
    expect(await account.loginInfo()).toMatchObject({ refused: true });

    expect(await account.saveLogin(login("changed"))).toEqual({ ok: true });
    expect(await account.request("devices")).toMatchObject({ ok: true });
  });

  it("keeps the working login when a new one is refused, and says why", async () => {
    const { xplora, account } = await signedIn();
    expect(await account.saveLogin(login("wrong"))).toMatchObject({ ok: false, message: expect.stringContaining("refused this password") });
    expect(await account.saveLogin({ ...login(), email: "other@example.com" })).toMatchObject({ ok: false, message: expect.stringContaining("no account") });
    xplora.keyAccepted = false;
    expect(await account.saveLogin(login())).toMatchObject({ ok: false, message: expect.stringContaining("needs an update") });
    expect(await account.request("devices")).toMatchObject({ ok: true });
  });

  it("stops after eight in a day", async () => {
    const { account, xplora, clock } = family();
    for (let i = 0; i < 9; i++) await account.saveLogin(login("wrong"));
    expect(xplora.signIns).toBe(8);
    clock.now += DAY + 1;
    expect(await account.saveLogin(login())).toEqual({ ok: true });
  });

  it("isn't brought back by a request that was under way when the login was removed", async () => {
    const { xplora, account, clock, storage } = await signedIn();
    clock.now += DAY;
    xplora.endSessions();
    const slow = account.request("devices");
    await account.forgetLogin();
    await slow;
    expect(await account.request("devices", {}, true)).toMatchObject({ ok: false, needsSetup: true });
    expect([...storage.data.keys()].filter((k) => k === "login" || k === "session")).toEqual([]);
  });

  it("stores nothing readable", async () => {
    const { storage } = await signedIn();
    const stored = JSON.stringify([...storage.data]);
    for (const secret of [login().passwordMd5, "parent@", "token-1"]) expect(stored).not.toContain(secret);
  });
});

describe("asking Xplora", () => {
  it("shares one request between the same questions, and asks again after a minute", async () => {
    const { xplora, account, clock } = await signedIn();
    await Promise.all([account.request("devices"), account.request("devices")]);
    expect(xplora.count("deviceList")).toBe(1);
    clock.now += 61_000;
    await account.request("devices");
    expect(xplora.count("deviceList")).toBe(2);
  });

  it("doesn't reuse a failure", async () => {
    const { xplora, account } = await signedIn();
    xplora.failNext = () => ({ status: 502, body: "<html>" });
    expect(await account.request("devices")).toMatchObject({ ok: false });
    expect(await account.request("devices")).toMatchObject({ ok: true });
  });

  it("asks again after a change", async () => {
    const { xplora, account } = await signedIn();
    await account.request("silentTimes", { uid: "kid-1" });
    await account.request("switchSilentTime", { silentId: "silent-1", status: "ENABLE" });
    expect(await account.request("silentTimes", { uid: "kid-1" })).toMatchObject({ data: [{ status: "ENABLE" }, { status: "DISABLE" }] });
    expect(xplora.count("SlientTimes")).toBe(2);
  });

  it("stays far below the rate Xplora blocks at", async () => {
    const { xplora, account, clock } = await signedIn();
    for (let i = 0; i < 310; i++) await account.request("devices", {}, true);
    expect(xplora.count("deviceList")).toBe(300);
    clock.now += HOUR + 1;
    expect(await account.request("devices", {}, true)).toMatchObject({ ok: true });
  });

  it("counts every request that waited for the same sign-in", async () => {
    const { account, clock, storage, xplora } = await signedIn();
    clock.now += 36 * DAY;
    await Promise.all(Array.from({ length: 20 }, (_, i) => account.request("alarms", { uid: `kid-${i}` })));
    expect(xplora.signIns).toBe(2);
    expect(storage.data.get("rate:requests")).toHaveLength(20);
  });

  it("sends a change again only when the token was refused before anything was done", async () => {
    const { xplora, account, clock } = await signedIn();
    clock.now += DAY;
    xplora.endSessions();
    expect(await account.request("sendText", { uid: "kid-1", text: "hi" })).toMatchObject({ ok: true });
    expect(xplora.count("SendChatText")).toBe(2);

    xplora.failNext = () => "drop";
    expect(await account.request("sendText", { uid: "kid-1", text: "hi" })).toMatchObject({ ok: false, maybeDone: true });
    expect(xplora.count("SendChatText")).toBe(3);
  });
});
