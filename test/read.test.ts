import { describe, expect, it } from "vitest";
import * as read from "../src/xplora/read.js";
import { localTime, noon, validTimeZone } from "../src/time.js";

const NOW = Date.UTC(2026, 11, 22, 16);
const HELSINKI = "Europe/Helsinki";
const aino: read.Child = { uid: "kid-1", name: "Aino", device: {} };

describe("Xplora's answers", () => {
  it("take numbers as text, and milliseconds as well as seconds", () => {
    const seconds = read.position({ lat: "60.17", lng: "24.94", tm: String(NOW / 1000 - 600) }, [], HELSINKI, NOW);
    expect(seconds).toMatchObject({ lat: 60.17, lng: 24.94, minutesAgo: 10, at: "2026-12-22T17:50+02:00" });
    expect(read.position({ lat: 60.17, lng: 24.94, tm: NOW - 600_000 }, [], HELSINKI, NOW)).toMatchObject({ minutesAgo: 10 });
  });

  it("give no position rather than a wrong one", () => {
    for (const l of [null, undefined, {}, { lat: 0, lng: 0, tm: 1 }, { lat: null, lng: 24, tm: 1 }, { lat: 60, lng: 24 }]) expect(read.position(l, [], HELSINKI, NOW)).toBeNull();
  });

  it("may be missing or of another shape altogether", () => {
    for (const raw of [null, undefined, "", {}, { list: null }, [null, 1]]) {
      expect([read.children(raw), read.zones(raw), read.stays(raw, [], HELSINKI, "2026-12-22"), read.messages(raw, aino, "me", HELSINKI), read.notifications(raw, [], HELSINKI), read.silentTimes(raw), read.alarms(raw), read.contacts(raw)].flat()).toEqual([]);
    }
  });

  it("tell a child's messages from others', and leave out what was deleted", () => {
    const entry = (sender: string, data: unknown, type = "TEXT") => ({ type, create: NOW / 1000, msgId: "m", sender: { id: sender }, data });
    const list = [entry("kid-1", "plain words"), entry("me", { text: "hi" }), entry("granny", { text: "hello", sender_name: "Granny" }), entry("kid-1", { text: "gone", delete_flag: 1 }), entry("kid-1", { emoticon_id: "M1999" }, "EMOTICON")];
    expect(read.messages({ list }, aino, "me", HELSINKI)).toMatchObject([
      { from: "Aino", text: "plain words" },
      { from: "you", text: "hi" },
      { from: "Granny", text: "hello" },
      { from: "Aino", kind: "deleted" },
      { from: "Aino", kind: "sticker", text: "a sticker this server has no emoji for (number 1999)" },
    ]);
    expect(JSON.stringify(read.messages({ list }, aino, "me", HELSINKI))).not.toContain("gone");
  });

  it("tell answered calls from the others", () => {
    const answered = (data: object) => (read.notifications({ list: [{ type: "CALL_LOG", create: 1, data }] }, [], HELSINKI)[0] as { answered?: boolean }).answered;
    expect([answered({ duration: 40, call_mode: 0, call_mode_detail: 1 }), answered({ duration: 12 }), answered({ duration: 0, call_mode: 2, call_mode_detail: 50 }), answered({ duration: 0 }), answered({ duration: 7, call_mode_detail: 50 }), answered({ duration: 7, call_mode: 2 })]).toEqual([true, true, false, false, false, false]);
  });

  it("say who called, unless Xplora's number for it is new", () => {
    const caller = (data: object) => (read.notifications({ list: [{ type: "CALL_LOG", create: 1, sender: { id: aino.uid }, data }] }, [aino], HELSINKI)[0] as { caller?: string }).caller;
    expect([caller({ call_type: 1, call_name: "Granny" }), caller({ call_type: "2", call_name: "Granny" }), caller({ call_type: 2 }), caller({ call_type: 3, call_name: "Granny" }), caller({})]).toEqual([aino.name, "Granny", "the other side", undefined, undefined]);
  });

  it("round-trip silent times", () => {
    expect(read.minutes("21:05")).toBe(1265);
    expect(read.silentTimes([{ id: 7, start: 1265, end: 1440, weekRepeat: read.weekRepeat(["sat", "sun"]), status: "DISABLE" }])).toEqual([{ id: "7", from: "21:05", to: "00:00", days: ["sun", "sat"], on: false }]);
  });
});

describe("school mode", () => {
  const time = (start: unknown, end: unknown, weekRepeat: unknown, status = "ENABLE") => ({ start, end, weekRepeat, status });
  /** 2026-12-22 is a Tuesday, two hours ahead of UTC */
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour - 2, minute);
  const school = [time(480, 840, "0111110")];
  const nights = [time(1260, 420, "0000010")];

  it("is active in its hours on its days", () => {
    const when = (now: number) => read.schoolMode(school, HELSINKI, now);
    expect(when(at(22, 8))).toEqual({ switchedOn: true, activeNow: true, until: "14:00" });
    for (const off of [at(22, 7, 59), at(22, 14), at(20, 10), at(26, 10)]) expect(when(off)).toEqual({ switchedOn: true, activeNow: false });
  });

  it("goes on after midnight when it ends the next morning", () => {
    const when = (now: number) => read.schoolMode(nights, HELSINKI, now);
    for (const on of [at(25, 21), at(25, 23, 59), at(26, 0), at(26, 6, 59)]) expect(when(on)).toEqual({ switchedOn: true, activeNow: true, until: "07:00" });
    for (const off of [at(25, 6), at(25, 20, 59), at(26, 7), at(26, 22)]) expect(when(off)).toMatchObject({ activeNow: false });
    expect(read.schoolMode([time(1260, 420, "0000001")], HELSINKI, at(27, 3))).toMatchObject({ activeNow: true });
  });

  it("ends with the last of the times that overlap", () => {
    expect(read.schoolMode([...school, time(600, 960, "1111111"), time("540", "1440", "0010000", "DISABLE")], HELSINKI, at(22, 11))).toMatchObject({ until: "16:00" });
    expect(read.schoolMode([time("0", "1440", "0010000")], HELSINKI, at(22, 11))).toEqual({ switchedOn: true, activeNow: true, until: "00:00" });
  });

  it("ends when the watch can be used again, not when the next of its times takes over", () => {
    const until = (times: object[], now: number) => read.schoolMode(times, HELSINKI, now);
    // Begins before the first ends, or just then
    for (const start of [990, 1020]) expect(until([time(960, 1020, "0010000"), time(start, 1200, "0111110")], at(22, 16, 5))).toEqual({ switchedOn: true, activeNow: true, until: "20:00" });
    expect(until([time(960, 1020, "0010000"), time(1021, 1200, "0111110")], at(22, 16, 5))).toMatchObject({ until: "17:00" });
    // Over midnight, from one day's hours into the next's
    expect(until([time(1200, 1440, "0010000"), time(0, 420, "0001000"), time(420, 480, "0000100")], at(22, 21))).toMatchObject({ until: "07:00" });
    expect(until([time(1260, 420, "0010000"), time(400, 840, "0111110")], at(23, 3))).toMatchObject({ until: "14:00" });
  });

  it("names no end when there's none within a day, or it can't be known", () => {
    for (const times of [[time(0, 1440, "1111111")], [time(480, 840, "0111110"), time(null, 900, "0010000")]]) expect(read.schoolMode(times, HELSINKI, at(22, 11))).toEqual({ switchedOn: true, activeNow: true });
  });

  it("can't tell from times that are no minutes of a day", () => {
    for (const [start, end] of [[960, -1], [960, 1500], [-30, 1200], [960, 1200.5]]) expect(read.schoolMode([time(start, end, "0010000")], HELSINKI, at(22, 16, 5))).toEqual({ switchedOn: true });
  });

  it("is off when nothing is switched on, and says nothing it can't know", () => {
    expect(read.schoolMode([time(480, 840, "1111111", "DISABLE")], HELSINKI, at(22, 11))).toEqual({ switchedOn: false, activeNow: false });
    expect(read.schoolMode([], HELSINKI, at(22, 11))).toEqual({ switchedOn: false, activeNow: false });
    for (const odd of [time(480, 840, "0000000"), time(null, 840, "1111111"), time(480, 480, "1111111"), time(480, 840, null)]) expect(read.schoolMode([odd], HELSINKI, at(22, 11))).toEqual({ switchedOn: true });
    expect(read.schoolMode(null, HELSINKI, at(22, 11))).toBeUndefined();
  });
});

describe("local time", () => {
  it("follows the clocks", () => {
    expect(localTime(Date.UTC(2026, 5, 1, 21, 30), HELSINKI)).toBe("2026-06-02T00:30+03:00");
    expect(localTime(Date.UTC(2026, 0, 1), "UTC")).toBe("2026-01-01T00:00+00:00");
    expect(localTime(noon("2026-03-29", HELSINKI), HELSINKI)).toBe("2026-03-29T12:00+03:00");
    expect(localTime(noon("2026-12-20", "America/St_Johns"), "America/St_Johns")).toBe("2026-12-20T12:00-03:30");
  });

  it("knows real time zones only", () => {
    expect([validTimeZone(HELSINKI), validTimeZone("Finland/Nowhere"), validTimeZone("")]).toEqual([true, false, false]);
  });
});
