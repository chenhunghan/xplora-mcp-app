import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connect } from "./support/client.js";
import { family, login } from "./support/family.js";

/** A Tuesday, 16:00 in Helsinki */
const START = Date.UTC(2026, 11, 22, 14);
const HOUR = 3_600_000;

let f: ReturnType<typeof family>;
let call: Awaited<ReturnType<typeof connect>>["call"];

const at = (now: number) => {
  f.clock.now = now;
  vi.setSystemTime(now);
};
const kid = (name: string) => f.xplora.kids.find((k) => k.name === name)!;
const settings = async (child: string) => (await call("xplora_watch_settings", { child })).data;

beforeEach(async () => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  f = family({ now: START });
  await f.account.saveLogin(login());
  ({ call } = await connect(f, "https://xplora.example.workers.dev"));
});
afterEach(() => vi.useRealTimers());

describe("school mode for now", () => {
  const start = (until: string) => call("xplora_school_mode_now", { child: "Aino", action: "start", until });

  it("starts at once and ends by itself", async () => {
    expect((await start("17:30")).data["done"]).toContain("until 17:30");
    expect(kid("Aino").silent.at(-1)).toMatchObject({ start: 960, end: 1050, weekRepeat: "0010000", status: "ENABLE" });
    expect(await settings("Aino")).toMatchObject({ schoolMode: { activeNow: true, until: "17:30" }, silentTimes: [{}, {}, { removedByItself: true }] });
    expect((await settings("Aino"))["silentTimes"][0]).not.toHaveProperty("removedByItself");
    at(f.alarm.at!);
    expect(f.clock.now).toBe(START + 1.5 * HOUR + 60_000);
    await f.temporaries.due();
    expect(kid("Aino").silent).toHaveLength(2);
  });

  /** Xplora refuses to take it off for as long as the server tries */
  const leftBehind = async () => {
    f.xplora.down = (name) => name === "RemoveSilentTime";
    while (f.alarm.at) {
      at(f.alarm.at);
      delete f.alarm.at;
      await f.temporaries.due();
    }
  };

  it("is shown as left behind when it couldn't be ended, also when its start wasn't confirmed", async () => {
    for (const lost of [false, true]) {
      if (lost) f.xplora.failNext = (name) => (name === "AddSilentTime" ? "drop" : undefined);
      expect((await start("17:30")).error).toBe(lost);
      await leftBehind();
      const left = (await settings("Aino"))["silentTimes"][2];
      expect(left).toMatchObject({ from: "16:00", to: "17:30", couldNotBeRemoved: true });
      expect(left).not.toHaveProperty("removedByItself");
      f.xplora.down = () => false;
      await call("xplora_school_mode_now", { child: "Aino", action: "stop" });
      at(START);
    }
  });

  it("ends what was left behind a week ago before a new one starts, or doesn't start it", async () => {
    await start("18:00");
    await leftBehind();
    at(START + 7 * 24 * HOUR + HOUR / 6);
    const { error, text } = await start("17:00");
    expect([error, text]).toEqual([true, expect.stringContaining("no new one was started")]);
    expect(kid("Aino").silent.slice(2).map((s) => s.end)).toEqual([1080]);
    f.xplora.down = () => false;
    expect((await start("17:00")).data["done"]).toMatch(/until 17:00.*It ends by itself\.$/);
    expect(kid("Aino").silent.slice(2).map((s) => s.end)).toEqual([1020]);
  });

  it("goes past midnight, but not further than 12 hours", async () => {
    at(START + 6 * HOUR);
    expect((await start("07:00")).error).toBe(false);
    expect(kid("Aino").silent.at(-1)).toMatchObject({ start: 1320, end: 420, weekRepeat: "0010000" });
    expect(f.alarm.at).toBe(START + 15 * HOUR + 60_000);
    for (const wrong of ["10:30", "22:00", "22:01"]) expect((await start(wrong)).error, wrong).toBe(true);
    expect(kid("Aino").silent).toHaveLength(3);
  });

  it("takes a new end instead of the old one, and stops early", async () => {
    await start("17:00");
    await start("18:00");
    expect(kid("Aino").silent.map((s) => s.end)).toEqual([840, 420, 1080]);
    expect((await call("xplora_school_mode_now", { child: "Aino", action: "stop" })).data["done"]).toContain("Ended");
    expect(kid("Aino").silent).toHaveLength(2);
    expect((await call("xplora_school_mode_now", { child: "Aino", action: "stop" })).text).toContain("didn't put");
  });

  const stop = () => call("xplora_school_mode_now", { child: "Aino", action: "stop" });
  /** Holds the requests that add one, until all are let go */
  const slowToStart = () => {
    const letGo: (() => void)[] = [];
    f.xplora.hold = (name, what) => (name === "AddSilentTime" && what === "request" ? new Promise((go) => letGo.push(go)) : undefined);
    return { letGo, asked: () => vi.waitFor(() => expect(letGo).toHaveLength(1)) };
  };

  it("stops what's still being started, also when the start's own answer is lost", async () => {
    for (const lost of [false, true]) {
      const { letGo, asked } = slowToStart();
      const starting = start("17:30");
      await asked();
      const stopping = stop();
      await new Promise((r) => setTimeout(r, 20));
      if (lost) f.xplora.failNext = (name) => (name === "AddSilentTime" ? "drop" : undefined);
      letGo[0]!();
      expect((await starting).error).toBe(lost);
      expect((await stopping).data["done"]).toBe("Ended school mode on Aino's watch");
      expect(kid("Aino").silent).toHaveLength(2);
      expect(f.alarm.at).toBeUndefined();
    }
  });

  it("counts the end that was said last, when the first start is still at work", async () => {
    const { letGo, asked } = slowToStart();
    const both = [start("18:00"), start("17:00")];
    await asked();
    f.xplora.hold = () => undefined;
    letGo[0]!();
    expect((await Promise.all(both)).map((r) => r.error)).toEqual([false, false]);
    expect(kid("Aino").silent.slice(2).map((s) => s.end)).toEqual([1020]);
  });

  it("isn't said to be on when its end passed while Xplora took its time", async () => {
    // Behind another child's
    let { letGo, asked } = slowToStart();
    const waits = [call("xplora_school_mode_now", { child: "Eero", action: "start", until: "17:00" })];
    await asked();
    waits.push(start("16:03"), call("xplora_alarm", { child: "Aino", action: "add", at: "16:04", once: true }));
    await new Promise((r) => setTimeout(r, 20));
    f.xplora.hold = () => undefined;
    at(START + 5 * 60_000);
    letGo[0]!();
    const [, late, alarm] = await Promise.all(waits);
    expect([late!.error, late!.text]).toEqual([true, expect.stringMatching(/over by now.*Nothing was done\.$/)]);
    expect(kid("Aino").silent).toHaveLength(2);
    expect(alarm!.data["done"]).toMatch(/passed by then/);

    // Its own request
    ({ letGo, asked } = slowToStart());
    const own = start("16:10");
    await asked();
    at(START + 11 * 60_000);
    letGo[0]!();
    expect((await own).data["done"]).toMatch(/until 16:10, which is over by now/);
  });

  it("never says it's ended while a start that Xplora didn't confirm can still come", async () => {
    f.xplora.failNext = (name) => (name === "AddSilentTime" ? { status: 502, body: "<html>" } : undefined);
    expect((await start("18:00")).text).toContain("may have gone through");
    const stopped = await stop();
    expect(stopped).toMatchObject({ error: true, text: expect.stringMatching(/can still come on.*ends by itself at 18:00/) });
    expect(stopped.text).not.toMatch(/Ended|Nothing was done/);

    // It isn't in the way of a new one, which says what it can't promise
    expect((await start("17:00")).data["done"]).toMatch(/until 17:00.*never confirmed.*until 18:00/);
    kid("Aino").silent.push({ id: "late", start: 960, end: 1080, weekRepeat: "0010000", description: "", status: "ENABLE" });
    at(f.alarm.at!);
    await f.temporaries.due();
    expect(kid("Aino").silent.map((s) => s.id)).toEqual(["silent-1", "silent-2", "late"]);
    at(f.alarm.at!);
    await f.temporaries.due();
    expect(kid("Aino").silent).toHaveLength(2);
    expect((await stop()).text).toContain("didn't put");
  });

  const REFUSED = { status: 200, body: '{"errors":[{"code":"E200011","message":"failed."}]}' };
  const NO = { status: 200, body: '{"data":{"addSilentTime":false}}' };
  const LOST = { status: 502, body: "<html>" };
  it.each([
    [true, "AddSilentTime", REFUSED, /E200011.*has ended, and no new one was started\.$/],
    [true, "AddSilentTime", NO, /didn't accept it\. .*has ended, and no new one was started\.$/],
    [true, "AddSilentTime", LOST, /has ended.*new one may have started: don't do it again.*xplora_watch_settings/],
    [true, "RemoveSilentTime", LOST, /may have ended, and no new one was started.*xplora_watch_settings/],
    [true, "RemoveSilentTime", REFUSED, /couldn't be ended, so no new one was started\. Nothing was done\.$/],
    [true, "SlientTimes", LOST, /couldn't be ended, so no new one was started\. Nothing was done\.$/],
    [false, "AddSilentTime", REFUSED, /Nothing was done\.$/],
    [false, "AddSilentTime", LOST, /may have gone through: don't do it again/],
    // An error of the server's own, though it has a code
    [false, "AddSilentTime", { ...REFUSED, status: 500 }, /may have gone through: don't do it again/],
  ])("says how things stand when a new end isn't taken (one is on: %s, %s fails, %#)", async (on, name, answer, said) => {
    if (on) await start("17:00");
    f.xplora.failNext = (n) => (n === name ? answer : undefined);
    const { error, text } = await start("18:00");
    expect([error, text]).toEqual([true, expect.stringMatching(said)]);
    expect(text).not.toMatch(/again in a few minutes.*don't do it again/);
    // Never on for longer than was asked, and never in two ways
    expect(kid("Aino").silent.slice(2).map((s) => s.end)).toEqual(on && name !== "AddSilentTime" ? [1020] : []);
  });

  it("says when weekly hours keep the watch in it for longer, whether it's started or stopped", async () => {
    Object.assign(kid("Aino").silent[0]!, { start: 990, end: 1200, status: "ENABLE" });
    expect((await start("17:00")).data["done"]).toMatch(/until 20:00.*ends by itself at 17:00, but/);
    at(START + HOUR / 2);
    const { done } = (await call("xplora_school_mode_now", { child: "Aino", action: "stop" })).data;
    expect(done).toMatch(/still in school mode until 20:00.*xplora_silent_time/);
    expect(kid("Aino").silent).toHaveLength(2);
    expect((await call("xplora_where", { child: "Aino" })).data["children"][0].schoolMode).toMatchObject({ activeNow: true, until: "20:00" });
  });

  it("doesn't promise an end it couldn't check, and still counts as done", async () => {
    for (const lost of [() => Promise.reject(new Error("restarted")), async () => ({ ok: false as const, message: "Xplora didn't answer." })]) {
      const real = f.account.request.bind(f.account);
      let added = false;
      f.account.request = async (...a) => {
        if (added && a[0] === "silentTimes") return lost();
        added ||= a[0] === "addSilentTime";
        return real(...a);
      };
      expect(await start("17:00")).toMatchObject({ error: false, text: expect.stringContaining("until at least 17:00") });
      f.account.request = real;
      expect((await call("xplora_school_mode_now", { child: "Aino", action: "stop" })).data["done"]).toBe("Ended school mode on Aino's watch");
    }
  });

  it("doesn't start a second one when the first can't be ended", async () => {
    await start("17:00");
    f.xplora.down = (name) => name === "RemoveSilentTime";
    expect((await start("18:00")).error).toBe(true);
    expect(kid("Aino").silent).toHaveLength(3);
  });
});

describe("alarms", () => {
  const alarm = (args: object) => call("xplora_alarm", { child: "Aino", ...args });
  const last = () => kid("Aino").alarms.at(-1)!;

  it("repeat every week, and can be changed, switched and removed", async () => {
    expect((await alarm({ action: "add", at: "07:15", days: ["mon", "fri"], name: "Bus" })).data["done"]).toContain("every week");
    expect(last()).toMatchObject({ name: "Bus", occurMin: 435, weekRepeat: "0100010", status: "ENABLE" });
    const { id } = last();
    expect((await settings("Aino"))["alarms"].at(-1)).toEqual({ id, at: "07:15", days: ["mon", "fri"], on: true, name: "Bus" });
    await alarm({ action: "off", id });
    expect(last().status).toBe("DISABLE");
    await alarm({ action: "remove", id });
    expect(kid("Aino").alarms).toHaveLength(2);
  });

  it("are edited where the watch allows it, and replaced where it doesn't", async () => {
    await alarm({ child: "Eero", action: "add", at: "07:15", days: ["mon"], name: "Bus" });
    const { id } = kid("Eero").alarms[0]!;
    expect((await alarm({ child: "Eero", action: "change", id, at: "07:20" })).data["done"]).toContain("Changed");
    expect(kid("Eero").alarms).toMatchObject([{ id, name: "Bus", occurMin: 440, weekRepeat: "0100000" }]);

    expect((await alarm({ action: "change", id: "alarm-2", days: ["wed"] })).data["done"]).toContain("Changed");
    expect(kid("Aino").alarms).toMatchObject([{ id: "alarm-1" }, { name: "Football", occurMin: 1020, weekRepeat: "0001000", status: "DISABLE" }]);
    expect(last().id).not.toBe("alarm-2");
  });

  it("keep the old one when it can't be replaced, and say when both are there", async () => {
    f.xplora.down = (name) => name === "AddAlarm";
    expect((await alarm({ action: "change", id: "alarm-1", at: "07:20" })).error).toBe(true);
    expect(kid("Aino").alarms.map((a) => a.id)).toEqual(["alarm-1", "alarm-2"]);
    f.xplora.down = (name) => name === "RemoveAlarm";
    expect((await alarm({ action: "change", id: "alarm-1", at: "07:20" })).text).toMatch(/new one was added, but the old one may still be there.*don't do it again/);
    expect(kid("Aino").alarms).toHaveLength(3);
  });

  it.each([
    ["alarm-1", "RemoveAlarm", { status: 429, body: "" }, /the old one is still there\..*don't do it again.*xplora_watch_settings.*remove the old one/],
    ["alarm-1", "RemoveAlarm", { status: 200, body: '{"data":{"removeAlarm":false}}' }, /the old one is still there\..*don't do it again/],
    ["alarm-1", "RemoveAlarm", { status: 502, body: "" }, /the old one may still be there\..*don't do it again/],
    ["alarm-2", "ModifyAlarm", { status: 429, body: "" }, /it is on, and the old one is still there, off\..*don't do it again.*switch the new one off/],
    ["alarm-2", "ModifyAlarm", { status: 502, body: "" }, /it may be on, and the old one is still there, off\..*don't do it again/],
  ])("say what's on the watch, and nothing about trying again, when one was only half replaced (%s, %s, %#)", async (id, name, answer, said) => {
    f.xplora.failNext = (n) => (n === name && kid("Aino").alarms.length === 3 ? answer : undefined);
    const { error, text } = await alarm({ action: "change", id, at: "07:20" });
    expect([error, text]).toEqual([true, expect.stringMatching(said)]);
    expect(text).not.toMatch(/again in|before trying again|Nothing was done/);
    expect(kid("Aino").alarms).toHaveLength(3);
  });

  it("aren't changed when they, or a school mode, are removed by themselves at a set time", async () => {
    await alarm({ action: "add", at: "17:00", once: true });
    expect((await alarm({ action: "change", id: last().id, at: "19:00" })).text).toContain("rings once");
    expect(last().occurMin).toBe(1020);
    await call("xplora_school_mode_now", { child: "Aino", action: "start", until: "17:00" });
    const { id } = kid("Aino").silent.at(-1)!;
    expect((await call("xplora_silent_time", { child: "Aino", action: "change", id, to: "19:00" })).text).toContain("xplora_school_mode_now");
    expect(kid("Aino").silent.at(-1)!.end).toBe(1020);
  });

  it("ring once on the next such day, and are removed after it", async () => {
    expect((await alarm({ action: "add", at: "15:00", once: true })).data["done"]).toContain("15:00 on 2026-12-23, once");
    expect(last()).toMatchObject({ weekRepeat: "0001000", name: "Alarm" });
    await alarm({ action: "add", at: "07:00", days: ["tue"], once: true });
    expect(last()).toMatchObject({ weekRepeat: "0010000" });
    expect((await f.temporaries.list("kid-1", "alarm")).map((t) => new Date(t.until).toISOString())).toEqual(expect.arrayContaining(["2026-12-23T13:15:00.000Z", "2026-12-29T05:15:00.000Z"]));
    at(f.alarm.at!);
    await f.temporaries.due();
    expect(kid("Aino").alarms).toHaveLength(3);
    expect(f.alarm.at).toBe(Date.UTC(2026, 11, 29, 5, 16));
  });

  it("need what they need", async () => {
    for (const args of [{ action: "add", at: "07:00" }, { action: "add", days: ["mon"] }, { action: "add", at: "07:00", days: ["mon", "tue"], once: true }, { action: "change", id: "alarm-1" }, { action: "off", id: "alarm-9" }]) expect((await alarm(args)).text).toContain("Nothing was done");
    expect(kid("Aino").alarms).toHaveLength(2);
  });
});

describe("safe zones", () => {
  const zone = (args: object) => call("xplora_safe_zone", { child: "Aino", ...args });

  it("are added where the watch is or at a place, changed and removed", async () => {
    expect((await zone({ action: "add", name: "School", here: true })).data["done"]).toContain("11 minutes ago");
    expect(kid("Aino").zones).toMatchObject([{ name: "School", lat: "60.17", lng: "24.94", rad: 300 }]);
    expect(f.xplora.asked.at(-1)).toMatchObject({ variables: { groupId: "group-2" } });
    await zone({ action: "add", name: "Field", lat: 60.2, lng: 24.9, radiusMeters: 500, address: "Field Road" });
    expect(f.xplora.asked.at(-1)).toMatchObject({ variables: { groupId: "group-1" } });
    const { id } = kid("Aino").zones[1]!;
    await zone({ action: "change", id, radiusMeters: 400 });
    expect(kid("Aino").zones[1]).toEqual({ id, name: "Field", lat: "60.2", lng: "24.9", rad: 400, address: "Field Road" });
    expect((await settings("Aino"))["safeZones"][1]).toMatchObject({ id, name: "Field", radiusMeters: 400 });
    await zone({ action: "remove", id });
    expect(kid("Aino").zones).toHaveLength(1);
    expect((await zone({ action: "add", name: "Yard", lat: 60.2, lng: 24.9 })).text).toContain("tried again in a few minutes. Nothing was done.");
    expect((await zone({ action: "add", name: "Yard", lat: 60.2, lng: 24.9, radiusMeters: 200 })).error).toBe(true);
    expect(kid("Aino").zones).toHaveLength(1);
  });

  it("are never put at a guessed place", async () => {
    for (const args of [{ action: "add", name: "Home" }, { action: "add", name: "Home", lat: 60 }, { action: "add", name: "Home", lat: 60, lng: 24, here: true }, { action: "add", here: true }, { action: "change", id: "zone-9", name: "Home" }]) expect((await zone(args)).text).toContain("Nothing was done");
    kid("Aino").position.tm = 0;
    expect((await zone({ action: "add", name: "Home", here: true })).text).toContain("no known position");
    expect(kid("Aino").zones).toEqual([]);
  });
});

describe("messages", () => {
  it("can be a sticker, which reads back as the same one", async () => {
    expect((await call("xplora_send_message", { child: "Aino", sticker: "👍" })).data["done"]).toBe("Sent to Aino: 👍");
    expect(f.xplora.asked.at(-1)).toMatchObject({ variables: { emoticonId: "M1014" } });
    expect((await call("xplora_messages", { child: "Aino" })).data["messages"].at(-1)).toMatchObject({ from: "you", text: "👍" });
    for (const wrong of [{}, { text: "Hi", sticker: "👍" }, { sticker: "🦖" }]) expect((await call("xplora_send_message", { child: "Aino", ...wrong })).error).toBe(true);
  });

  it("are marked read, the child's only", async () => {
    expect((await call("xplora_mark_read", { child: "Eero" })).data["done"]).toContain("Marked 2 from Eero as read.");
    expect(kid("Eero").chats.filter((c) => c.readFlag === 2)).toEqual([]);
    const asked = f.xplora.count("setReadChatMsg");
    expect((await call("xplora_mark_read", { child: "Eero" })).data["done"]).toContain("Nothing");
    expect([asked, f.xplora.count("setReadChatMsg")]).toEqual([2, 2]);
  });

  it("says how far it got when marking stops halfway", async () => {
    f.xplora.down = (name) => name === "setReadChatMsg" && f.xplora.count("setReadChatMsg") > 1;
    expect(await call("xplora_mark_read", { child: "Eero" })).toMatchObject({ error: true, text: expect.stringMatching(/^1 of 2 were marked, then: .*don't do it again\. Look in xplora_messages\.$/) });
  });

  it("says that the rest weren't marked when that's sure, and when to go on", async () => {
    f.xplora.failNext = (name) => (name === "setReadChatMsg" && f.xplora.count("setReadChatMsg") > 1 ? { status: 429, body: "" } : undefined);
    const { error, text } = await call("xplora_mark_read", { child: "Eero" });
    expect([error, text]).toEqual([true, expect.stringMatching(/^1 of 2 were marked, the rest weren't: .*before trying again\.$/)]);
  });
});
