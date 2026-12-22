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
      { from: "Aino", kind: "sticker", sticker: "sticker 1999" },
    ]);
    expect(JSON.stringify(read.messages({ list }, aino, "me", HELSINKI))).not.toContain("gone");
  });

  it("tell answered calls from the others", () => {
    const answered = (data: object) => (read.notifications({ list: [{ type: "CALL_LOG", create: 1, data }] }, [], HELSINKI)[0] as { answered?: boolean }).answered;
    expect([answered({ duration: 40, call_mode: 0, call_mode_detail: 1 }), answered({ duration: 12 }), answered({ duration: 0, call_mode: 2, call_mode_detail: 50 }), answered({ duration: 0 }), answered({ duration: 7, call_mode_detail: 50 }), answered({ duration: 7, call_mode: 2 })]).toEqual([true, true, false, false, false, false]);
  });

  it("round-trip silent times", () => {
    expect(read.minutes("21:05")).toBe(1265);
    expect(read.silentTimes([{ id: 7, start: 1265, end: 1440, weekRepeat: read.weekRepeat(["sat", "sun"]), status: "DISABLE" }])).toEqual([{ id: "7", from: "21:05", to: "00:00", days: ["sun", "sat"], on: false }]);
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
