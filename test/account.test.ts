import { describe, expect, it, vi } from "vitest";
import type { XploraEmulator } from "./emulator/xplora.js";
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
    expect(await account.saveLogin(login("wrong"))).toMatchObject({ ok: false, field: "password", message: expect.stringContaining("accept that password") });
    expect(await account.saveLogin({ ...login(), email: "other@example.com" })).toMatchObject({ ok: false, field: "account", message: expect.stringContaining("know that email") });
    xplora.keyAccepted = false;
    expect(await account.saveLogin(login())).toMatchObject({ ok: false, message: expect.stringContaining("needs an update") });
    expect(await account.request("devices")).toMatchObject({ ok: true });
  });

  it("happens once for a form that's sent twice", async () => {
    const { account, xplora, clock } = family();
    expect(await Promise.all([account.saveLogin(login()), account.saveLogin(login())])).toEqual([{ ok: true }, { ok: true }]);
    expect(xplora.signIns).toBe(1);
    // The second click can also come when the first one is done, while the app is still being connected
    expect(await account.saveLogin(login())).toEqual({ ok: true });
    expect(xplora.signIns).toBe(1);
    await Promise.all([account.saveLogin(login("wrong")), account.saveLogin(login())]);
    expect(xplora.signIns).toBe(3);
    clock.now += 60_000;
    await account.saveLogin(login());
    expect(xplora.signIns).toBe(4);
    await account.forgetLogin();
    await account.saveLogin(login());
    expect([xplora.signIns, (await account.loginInfo())?.refused]).toEqual([5, false]);
  });

  it("isn't tried again at once with what Xplora just refused, but is when Xplora didn't answer", async () => {
    const { account, xplora, clock } = family();
    const refused = await account.saveLogin(login("wrong"));
    expect(refused).toMatchObject({ ok: false, field: "password" });
    expect(await account.saveLogin(login("wrong"))).toEqual(refused);
    expect(xplora.signIns).toBe(1);
    clock.now += 60_000;
    await account.saveLogin(login("wrong"));
    expect(xplora.signIns).toBe(2);
    xplora.failNext = () => "drop";
    expect(await account.saveLogin(login())).toMatchObject({ ok: false });
    expect(await account.saveLogin(login())).toEqual({ ok: true });
  });

  it("isn't given up when an answer says nothing about it, but is when it gives no sign-in", async () => {
    const { account, xplora, clock } = await signedIn();
    const answers = async (body: string) => {
      clock.now += 36 * DAY;
      xplora.failNext = (name) => (name === "signInWithEmailOrPhone" ? { status: 200, body } : undefined);
      return account.request("devices");
    };
    for (const body of ["{}", '{"data":null}', '{"data":{}}']) {
      expect(await answers(body)).toMatchObject({ ok: false, message: expect.stringContaining("Try again in a few minutes") });
      expect(await account.loginInfo()).toMatchObject({ refused: false });
      expect(await account.request("devices")).toMatchObject({ ok: true });
    }
    // Could be Xplora's no, and trying it again and again is what gets an account blocked
    expect(await answers('{"data":{"signInWithEmailOrPhone":null}}')).toMatchObject({ ok: false, needsSetup: true });
    expect(await account.loginInfo()).toMatchObject({ refused: true });
  });

  it("isn't needed for another time zone, which stays when logging in again, also when that had started before", async () => {
    const { account, xplora, restart, storage, clock } = await signedIn();
    await account.setTimeZone("Asia/Tokyo");
    expect(await restart().loginInfo()).toMatchObject({ timeZone: "Asia/Tokyo" });
    expect(JSON.stringify([...storage.data])).not.toContain("Tokyo");
    expect(xplora.signIns).toBe(1);
    clock.now += 60_000;
    const again = account.saveLogin(login());
    await account.setTimeZone("Europe/Lisbon");
    expect([await again, xplora.signIns]).toEqual([{ ok: true }, 2]);
    expect(await account.loginInfo()).toMatchObject({ timeZone: "Europe/Lisbon" });
    const late = account.setTimeZone("Asia/Tokyo");
    await account.forgetLogin();
    await late;
    await account.saveLogin(login());
    expect(await account.loginInfo()).toMatchObject({ timeZone: "Europe/Helsinki" });
  });

  it("stops after eight in a day", async () => {
    const { account, xplora, clock } = family();
    for (let i = 0; i < 9; i++) await account.saveLogin(login(`wrong ${i}`));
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
    expect([...storage.data.keys()].filter((k) => k === "login" || k === "session" || k === "time-zone")).toEqual([]);
  });

  /** Holds each sign-in until it's let go, by its place in the row */
  const slowSignIns = (xplora: XploraEmulator) => {
    const letGo: (() => void)[] = [];
    xplora.hold = (name, what) => (name === "signInWithEmailOrPhone" && what === "request" ? new Promise((go) => letGo.push(go)) : undefined);
    return { letGo, asked: (n: number) => vi.waitFor(() => expect(letGo).toHaveLength(n)) };
  };

  it("isn't saved by a form that was still at work when the login was removed", async () => {
    const { xplora, account, clock, storage } = await signedIn();
    clock.now += DAY;
    const { letGo, asked } = slowSignIns(xplora);
    const form = account.saveLogin(login());
    await asked(1);
    await account.forgetLogin();
    letGo[0]!();
    expect(await form).toMatchObject({ ok: false, message: expect.stringContaining("wasn't saved") });
    expect(await account.loginInfo()).toBeNull();
    expect([storage.data.has("login"), storage.data.has("session")]).toEqual([false, false]);
  });

  it("keeps the last of two forms, whichever Xplora answers first, but not one that was refused", async () => {
    const { account, xplora } = family();
    const { letGo, asked } = slowSignIns(xplora);
    const inTokyo = { ...login(), timeZone: "Asia/Tokyo" };
    const forms = [account.saveLogin(login()), account.saveLogin(inTokyo)];
    await asked(2);
    letGo[1]!();
    expect(await forms[1]).toEqual({ ok: true });
    letGo[0]!();
    expect(await forms[0]).toMatchObject({ ok: false });
    expect(await account.loginInfo()).toMatchObject({ timeZone: "Asia/Tokyo" });

    const right = account.saveLogin(login());
    const wrong = account.saveLogin(login("wrong"));
    await asked(4);
    letGo[3]!();
    expect(await wrong).toMatchObject({ ok: false, field: "password" });
    letGo[2]!();
    expect(await right).toEqual({ ok: true });
    expect(xplora.signIns).toBe(4);
  });

  it("answers what's asked after the login was removed or changed with what's saved then, not with a sign-in from before", async () => {
    for (const removed of [true, false]) {
      const { account, xplora, clock } = await signedIn();
      clock.now += DAY;
      xplora.endSessions();
      if (!removed) xplora.password = "changed";
      const { letGo, asked } = slowSignIns(xplora);
      const before = account.request("devices");
      await asked(1);
      if (removed) await account.forgetLogin();
      else {
        const form = account.saveLogin(login("changed"));
        await asked(2);
        letGo[1]!();
        expect(await form).toEqual({ ok: true });
      }
      const after = account.request("notifications");
      await new Promise((r) => setTimeout(r, 5));
      letGo[0]!();
      // Asked before, so it may still be answered
      expect(await before).toMatchObject({ ok: removed });
      for (const answer of [await after, await account.request("notifications")]) expect(answer).toMatchObject(removed ? { ok: false, needsSetup: true } : { ok: true });
      expect(await account.loginInfo()).toEqual(removed ? null : expect.objectContaining({ refused: false }));
    }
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
