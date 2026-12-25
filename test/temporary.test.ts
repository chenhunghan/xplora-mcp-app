import { beforeEach, describe, expect, it } from "vitest";
import { family, login } from "./support/family.js";

/** A Tuesday, 16:00 in Helsinki */
const START = Date.UTC(2026, 11, 22, 14);
const MIN = 60_000;
const UNTIL = START + 60 * MIN;
const now = { start: 960, end: 1020, weekRepeat: "0010000", description: "" };

let f: ReturnType<typeof family>;
beforeEach(async () => {
  f = family({ now: START });
  await f.account.saveLogin(login());
});

const silent = () => f.xplora.kids[0]!.silent;
const add = () => f.temporaries.add("silentTime", "kid-1", now, UNTIL);
/** Goes to when the alarm is set for, and lets it go off */
const wake = async () => {
  f.clock.now = f.alarm.at!;
  delete f.alarm.at;
  await f.temporaries.due();
};

describe("what's added for a while", () => {
  it("is removed when it's over, and then nothing runs any more", async () => {
    expect(await add()).toMatchObject({ ok: true });
    expect(silent()).toHaveLength(3);
    expect(await f.temporaries.list("kid-1", "silentTime")).toMatchObject([{ until: UNTIL }]);
    expect(await f.temporaries.list("kid-1", "alarm")).toEqual([]);
    expect(f.alarm.at).toBe(UNTIL + MIN);
    await wake();
    expect(silent().map((s) => s.id)).toEqual(["silent-1", "silent-2"]);
    expect(await f.temporaries.list("kid-1", "silentTime")).toEqual([]);
    expect(f.alarm.at).toBeUndefined();
  });

  it("is removed too when the answer to adding it was lost", async () => {
    f.xplora.failNext = (name) => (name === "AddSilentTime" ? "drop" : undefined);
    expect(await add()).toMatchObject({ ok: false, maybeDone: true });
    expect(silent()).toHaveLength(3);
    await wake();
    expect(silent()).toHaveLength(2);
  });

  it("isn't kept when Xplora refused it", async () => {
    f.xplora.failNext = (name) => (name === "AddSilentTime" ? { status: 200, body: '{"errors":[{"code":"E000001","message":"failed."}]}' } : undefined);
    expect(await add()).toMatchObject({ ok: false });
    expect(await f.temporaries.list("kid-1", "silentTime")).toEqual([]);
    expect(f.alarm.at).toBeUndefined();
  });

  it("is tried again later when Xplora is down, less and less often, and given up before a week", async () => {
    await add();
    f.xplora.down = () => true;
    const waits: number[] = [];
    while (f.alarm.at) {
      const before = f.alarm.at;
      await wake();
      if (f.alarm.at) waits.push((f.alarm.at - before) / MIN);
    }
    expect(waits.slice(0, 5)).toEqual([5, 15, 60, 360, 360]);
    expect(f.clock.now - UNTIL).toBeLessThan(7 * 24 * 60 * MIN);
    expect(waits).toHaveLength(27);
  });

  it("is still removed when the server was off for longer than that, and has no connection at first", async () => {
    await add();
    f.clock.now = UNTIL + 9 * 24 * 60 * MIN;
    f.xplora.failNext = () => "drop";
    await f.temporaries.due();
    expect(silent()).toHaveLength(3);
    expect(f.alarm.at).toBe(f.clock.now + 5 * MIN);
    await wake();
    expect(silent()).toHaveLength(2);
    expect(f.alarm.at).toBeUndefined();
  });

  const DAY = 24 * 60 * MIN;
  /** Lets it go off until then */
  const wakeUntil = async (time: number) => {
    while (f.alarm.at && f.alarm.at <= time) await wake();
    f.clock.now = time;
  };

  it("waits for the next login, however long that takes, without signing in again", async () => {
    for (const removed of [true, false]) {
      f = family({ now: START });
      await f.account.saveLogin(login());
      await add();
      if (removed) await f.account.forgetLogin();
      else {
        f.xplora.endSessions();
        f.xplora.password = "changed";
      }
      await wakeUntil(START + 40 * DAY);
      // A refused one is tried once
      expect([f.xplora.signIns, silent().length]).toEqual([removed ? 1 : 2, 3]);
      expect(await f.account.saveLogin(login(f.xplora.password))).toEqual({ ok: true });
      await wakeUntil(START + 41 * DAY);
      expect(silent()).toHaveLength(2);
      expect(f.alarm.at).toBeUndefined();
    }
  });

  it("isn't taken for gone while the login of somebody without this child is there", async () => {
    await add();
    const [aino] = f.xplora.kids.splice(0, 1);
    await f.account.saveLogin(login());
    await wakeUntil(START + 40 * DAY);
    expect(aino!.silent).toHaveLength(3);
    f.xplora.kids.unshift(aino!);
    await f.account.saveLogin(login());
    await wakeUntil(START + 41 * DAY);
    expect(silent()).toHaveLength(2);
    expect(f.alarm.at).toBeUndefined();
  });

  it("isn't taken for gone by what another login, or this one a moment ago, had", async () => {
    await add();
    const real = f.account.request.bind(f.account);
    f.account.request = async (...a) => (a[0] === "silentTimes" ? { ok: true, data: [], userId: "somebody else" } : real(...a));
    await wake();
    expect(await f.temporaries.list()).toHaveLength(1);

    f.account.request = real;
    f.clock.now = f.alarm.at!;
    await f.account.request("devices");
    const [aino] = f.xplora.kids.splice(0, 1);
    await f.temporaries.due();
    expect(await f.temporaries.list()).toHaveLength(1);
    f.xplora.kids.unshift(aino!);
    await wake();
    expect(silent()).toHaveLength(2);
    expect(f.alarm.at).toBeUndefined();
  });

  it("isn't forgotten when it's given up, and tried again with the next one", async () => {
    await add();
    f.xplora.down = (name) => name === "RemoveSilentTime";
    await wakeUntil(START + 9 * DAY);
    expect(f.alarm.at).toBeUndefined();
    expect(await f.temporaries.list("kid-1")).toMatchObject([{ tries: 28 }]);
    f.xplora.down = () => false;
    await f.temporaries.add("alarm", "kid-2", { occurMin: 1000, start: 1000, weekRepeat: "0010000" }, f.clock.now + MIN);
    await wake();
    expect(silent()).toHaveLength(2);
    expect(await f.temporaries.list()).toEqual([]);
  });

  it("leaves alone what the owner removed, or has besides it", async () => {
    await add();
    f.xplora.kids[0]!.silent = silent().filter((s) => !s.id.endsWith("new"));
    await wake();
    expect(silent()).toHaveLength(2);
    expect(f.xplora.count("RemoveSilentTime")).toBe(0);
  });

  it("tells one whose adding wasn't confirmed from another that began at the same minute", async () => {
    f.xplora.failNext = (name) => (name === "AddSilentTime" ? "drop" : undefined);
    await add();
    await add();
    f.xplora.kids[0]!.silent.reverse();
    expect(await f.temporaries.end("kid-1", "silentTime")).toMatchObject({ ok: true, data: 2 });
    expect(silent()).toHaveLength(2);
  });

  it("is ended or removed as before when version 0.5.0 stored it", async () => {
    const stored = { kind: "silentTime", uid: "kid-1", start: 960, weekRepeat: "0010000", until: UNTIL, next: UNTIL + MIN, tries: 0 };
    for (const how of ["end", "due"] as const) {
      for (const id of [undefined, "old"]) {
        f.storage.data.set("temporary:old", { ...stored, ...(id && { id }) });
        silent().push({ ...now, id: "old", status: "ENABLE" });
        if (how === "end") expect(await f.temporaries.end("kid-1", "silentTime")).toMatchObject({ ok: true, data: 1 });
        f.clock.now = how === "end" ? START : UNTIL + MIN;
        if (how === "due") await f.temporaries.due();
        expect(silent()).toHaveLength(2);
        expect(await f.temporaries.list("kid-1", "silentTime")).toEqual([]);
      }
    }
  });

  it("ends early for one child only", async () => {
    await add();
    await f.temporaries.add("silentTime", "kid-2", now, UNTIL);
    expect(await f.temporaries.end("kid-1", "silentTime")).toMatchObject({ ok: true, data: 1 });
    expect([silent().length, f.xplora.kids[1]!.silent.length]).toEqual([2, 2]);
    expect(await f.temporaries.list("kid-2", "silentTime")).toHaveLength(1);
    expect(f.alarm.at).toBe(UNTIL + MIN);
    // Nothing left to wake up for: on the owner's own computer the server would stay for it
    await f.temporaries.end("kid-2", "silentTime");
    expect(f.alarm.at).toBeUndefined();
  });
});
