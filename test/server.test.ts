import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Client } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { dayAfter, localDay, localTime } from "../src/time.js";
import { ringing } from "./emulator/family.js";
import { connect } from "./support/client.js";
import { family, login } from "./support/family.js";

const ORIGIN = "https://xplora.example.workers.dev";

let f: ReturnType<typeof family>;
let client: Client;
let call: Awaited<ReturnType<typeof connect>>["call"];
let slept: () => number;

beforeEach(async () => {
  f = family();
  await f.account.saveLogin(login());
  ({ client, call, slept } = await connect(f, ORIGIN));
});

const kid = (name: string) => f.xplora.kids.find((k) => k.name === name)!;

describe("where the kids are", () => {
  it("gives each position with its age", async () => {
    const { data } = await call("xplora_where");
    expect(data["children"]).toMatchObject([
      { child: "Aino", position: { lat: 60.17, minutesAgo: 11, source: "cell" }, watch: { batteryPercent: 71, online: true, stepsToday: 4321, unreadMessages: 0 } },
      { child: "Eero", position: { minutesAgo: 64, source: "wifi" }, watch: { unreadMessages: 2 } },
    ]);
    expect(data["children"][0].position.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d\+0[23]:00$/);
    expect(f.xplora.count("askWatchLocate")).toBe(0);
  });

  it("names the safe zone, or the nearest one", async () => {
    kid("Aino").inZone = "School";
    kid("Eero").zones = [
      { id: "z1", name: "School", lat: "60.17", lng: "24.94", rad: 200, address: "" },
      { id: "z2", name: "Home", lat: "60.19", lng: "24.94", rad: 200, address: "" },
    ];
    expect((await call("xplora_where")).data["children"]).toMatchObject([{ position: { safeZone: "School" } }, { position: { nearestSafeZone: { name: "Home", distanceMeters: 1112 } } }]);
  });

  it("says whether school mode is on, and leaves it out when Xplora doesn't", async () => {
    Object.assign(kid("Eero").silent[0]!, { start: 0, end: 1440, weekRepeat: "1111111", status: "ENABLE" });
    const children = async () => (await call("xplora_where")).data["children"];
    expect(await children()).toMatchObject([{ schoolMode: { switchedOn: false, activeNow: false } }, { schoolMode: { switchedOn: true, activeNow: true } }]);
    // It never ends
    expect((await children())[1].schoolMode).not.toHaveProperty("until");
    expect((await call("xplora_watch_settings", { child: "Eero" })).data).toMatchObject({ schoolMode: { activeNow: true }, silentTimes: [{ on: true }] });
    f.clock.now += 61_000;
    f.xplora.failNext = (name) => (name === "SlientTimes" ? "drop" : undefined);
    const without = await children();
    expect(without).toHaveLength(2);
    expect(without[0]).toMatchObject({ child: "Aino", position: { lat: 60.17 } });
    expect(without[0]).not.toHaveProperty("schoolMode");
  });

  it("counts the steps of each day", async () => {
    const day = (back: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki", dateStyle: "short" }).format(f.clock.now - back * 86_400_000);
    kid("Aino").pastSteps = { [day(1)]: 9000, [day(2)]: 7000 };
    expect((await call("xplora_steps", { child: "Aino", days: 3 })).data).toEqual({ children: [{ child: "Aino", days: [{ date: day(2), steps: 7000 }, { date: day(1), steps: 9000 }, { date: day(0), steps: 4321 }] }] });
    expect((await call("xplora_steps", { days: 2 })).data["children"]).toHaveLength(2);
  });

  it("finds a child by part of the name, and says who there is otherwise", async () => {
    expect((await call("xplora_where", { child: "ain" })).data["children"]).toHaveLength(1);
    expect((await call("xplora_where", { child: "Zoe" })).text).toContain("Aino, Eero");
    expect((await call("xplora_messages")).text).toContain("Which child? Aino, Eero");
  });

  it("says what to do when two watches have one name", async () => {
    const other = kid("Eero");
    for (const name of ["Aino", "aino"]) {
      other.name = name;
      // The list of watches is asked for again after a minute
      f.clock.now += 120_000;
      expect((await call("xplora_messages", { child: "Aino" })).text).toBe(`Which child? Aino, ${name}. Give one of them another name in the Xplora app to tell them apart.`);
    }
  });

  it("asks each watch once for a fresh position, and says which didn't answer", async () => {
    kid("Eero").reachable = false;
    const { data } = await call("xplora_locate_now");
    expect(data["children"]).toMatchObject([
      { child: "Aino", fresh: true, position: { source: "gps" } },
      { child: "Eero", fresh: false, position: { minutesAgo: 64 } },
    ]);
    expect(f.xplora.count("askWatchLocate")).toBe(2);
    expect(f.xplora.count("deviceList")).toBe(6);
    expect(slept()).toBeLessThan(45_000);
  });

  it("stops waiting when every watch has answered", async () => {
    await call("xplora_locate_now");
    expect(slept()).toBe(14_000);
  });

  it("still finds one child when the other's watch can't be asked", async () => {
    f.xplora.failNext = (name) => (name === "askWatchLocate" ? { status: 200, body: JSON.stringify({ errors: [{ code: "E000001" }], data: { askWatchLocate: null } }) } : undefined);
    const { data } = await call("xplora_locate_now");
    expect(data["children"]).toMatchObject([
      { child: "Aino", fresh: false, problem: expect.stringContaining("E000001") },
      { child: "Eero", fresh: true },
    ]);
  });

  it("says why when Xplora stops answering while it waits", async () => {
    f.xplora.down = (name) => name === "deviceList" && f.xplora.count("askWatchLocate") > 0;
    expect((await call("xplora_locate_now", { child: "Aino" })).data["children"]).toMatchObject([{ fresh: false, problem: expect.stringContaining("readable answer"), position: { minutesAgo: 11 } }]);
  });

  it("folds a day's fixes into stays, near a zone or at an address", async () => {
    f = family({ now: Date.UTC(2026, 11, 22, 10) });
    await f.account.saveLogin(login());
    ({ call } = await connect(f, ORIGIN));
    kid("Eero").zones = [{ id: "z2", name: "Home", lat: "60.19", lng: "24.94", rad: 200, address: "" }];
    expect((await call("xplora_location_history", { child: "Eero", date: "2026-12-21" })).data["stays"]).toMatchObject([
      { from: "2026-12-21T11:40+02:00", to: "2026-12-21T11:50+02:00", near: "Home", fixes: 2 },
      { from: "2026-12-21T12:00+02:00", fixes: 1 },
    ]);
    expect((await call("xplora_location_history", { child: "Eero", date: "2026-12-01" })).data["stays"]).toEqual([]);
    expect(f.xplora.asked.at(-1)!.variables["date"]).toBe(Date.UTC(2026, 11, 1, 10) / 1000);
  });
});

it("says of an empty day that Xplora may not have it any more, unless it's a recent one", async () => {
  const daysAgo = (days: number) => dayAfter(localDay(Date.now(), "Europe/Helsinki"), -days);
  const history = (date: string) => call("xplora_location_history", { child: "Aino", date });
  for (const kid of f.xplora.kids) kid.history = [];
  expect((await history(daysAgo(3))).data).toMatchObject({ stays: [], note: expect.stringContaining("may not have this day any more") });
  expect((await history(daysAgo(2))).data).toEqual({ child: "Aino", date: daysAgo(2), stays: [] });
});

describe("what reaches them", () => {
  it("lists the chat of an older watch oldest first, with stickers as emoji", async () => {
    const { data } = await call("xplora_messages", { child: "Aino" });
    expect(data["messages"]).toMatchObject([
      { from: "Aino", kind: "photo", messageId: expect.any(String) },
      { from: "you", kind: "sticker", text: "👍" },
      { from: "Aino", text: "😄" },
      { from: "Aino", text: "😍" },
    ]);
    expect(JSON.stringify(data["messages"])).not.toContain("unread");
  });

  it("lists the chat of a newer watch, with what's unread", async () => {
    const { data } = await call("xplora_messages", { child: "Eero" });
    // The newer watch's own "Sent: emoticon" beside it would hide which one it is
    expect(data["messages"][0]).toMatchObject({ kind: "sticker", text: "😊" });
    expect(data["messages"].map((m: any) => [m.kind, m.unread ?? false])).toEqual([["sticker", false], ["text", false], ["voice", false], ["photo", true], ["video", true]]);
    expect(data["messages"][1]).toMatchObject({ from: "Eero", text: "Can I go to Leo's?" });
  });

  it("goes further back on both kinds of watch", async () => {
    for (const child of ["Aino", "Eero"]) {
      const all = (await call("xplora_messages", { child })).data["messages"];
      expect((await call("xplora_messages", { child, limit: 2, skip: 1 })).data["messages"]).toEqual(all.slice(-3, -1));
      expect((await call("xplora_messages", { child, skip: 50 })).data["messages"]).toEqual([]);
    }
    expect(f.xplora.count("Chats")).toBe(2);
  });

  it("shows a photo, links to the rest, and says when it's gone", async () => {
    const messages = [...(await call("xplora_messages", { child: "Eero" })).data["messages"]];
    const open = (kind: string, messageId = messages.find((m) => m.kind === kind).messageId) => call("xplora_open_media", { child: "Eero", messageId, kind });
    expect((await open("photo")).content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    const video = await open("video");
    expect(video.content.map((c) => c.type)).toEqual(["image", "text"]);
    expect(video.text).toContain(`${ORIGIN}/media/`);
    expect((await open("voice")).content.map((c) => c.type)).toEqual(["text"]);
    expect(await open("photo", "gone")).toMatchObject({ error: true, text: expect.stringContaining("may have been deleted") });
  });

  it("lists calls and alerts newest first, each with its child", async () => {
    const { data } = await call("xplora_notifications");
    expect(data["notifications"]).toMatchObject([
      { child: "Aino", event: "sos", position: { lat: 60.17 }, place: "Railway Square 1", batteryPercent: 44 },
      { child: "Eero", event: "call", with: "Granny", caller: "Eero", answered: false },
      { child: "Aino", event: "call", with: "Granny", caller: "Granny", answered: true, seconds: 75 },
      { event: "call", with: "Parent", caller: "Aino", answered: true },
      { event: "call", with: "Parent", caller: "Parent", answered: true },
      { child: "Eero", event: "low battery", batteryPercent: 12 },
      { event: "watch turned on", text: "Eero's watch is on" },
      { event: "watch turned off" },
      { child: "Aino", event: "watch turned on" },
    ]);
    expect(data["notifications"][6]).not.toHaveProperty("place");
    expect((await call("xplora_notifications", { child: "Eero" })).data["notifications"]).toHaveLength(5);
  });

  it("says how far back the calls and alerts go, also when another child's fill the list", async () => {
    const now = Math.floor(f.clock.now / 1000);
    const at = (s: number) => localTime(s * 1000, "Europe/Helsinki");
    const calls = (n: number) => Array.from({ length: n }, (_, i) => ringing(kid("Eero"), now - 60 * (i + 1), true));
    const sos = f.xplora.feed.find((e) => e.type === "SOS")!;
    const ask = async (args: object) => (f.clock.now += 31_000, (await call("xplora_notifications", { ...args })).data);

    // Aino's SOS is older than the 50 newest, which are all Eero's
    f.xplora.feed = [...calls(50), { ...sos, create: now - 7200 }];
    expect(await ask({ child: "Aino" })).toEqual({ notifications: [], backTo: at(now - 3000), older: expect.stringMatching(/newest 50 of all watches.*isn't in this answer/) });
    f.xplora.feed = [{ ...sos, create: now - 30 }, ...calls(9)];
    expect(await ask({ child: "Aino" })).toMatchObject({ notifications: [{ event: "sos" }], backTo: at(now - 540), older: expect.stringContaining("newest 50") });
    for (const args of [{ limit: 4 }, { limit: 3, child: "Eero" }]) expect(await ask(args)).toMatchObject({ backTo: at(now - 180), older: expect.stringContaining("higher limit") });
    for (const args of [{ limit: 4 }, { limit: 3, child: "Eero" }]) expect((await ask(args))["notifications"]).toHaveLength(args.limit);
    f.xplora.feed = [];
    expect(await ask({})).toEqual({ notifications: [], older: "Xplora gave no calls or alerts at all, of any watch." });
    // No list is no empty one: there may have been an SOS
    for (const nothing of ["null", '{"list":null}', "{}"]) {
      f.clock.now += 60_000;
      f.xplora.failNext = (name) => (name === "notifications" ? { status: 200, body: `{"data":{"notifications":${nothing}}}` } : undefined);
      expect(await call("xplora_notifications")).toMatchObject({ error: true, text: expect.stringContaining("isn't known") });
    }
  });

  it("shows an alert that can't be tied to a child whichever child is asked about", async () => {
    Object.assign(f.xplora.feed.find((e) => e.type === "SOS")!, { sender: { id: "watch-kid-1" } });
    for (const child of ["Aino", "Eero"]) {
      const [sos] = (await call("xplora_notifications", { child })).data["notifications"];
      expect(sos).toMatchObject({ event: "sos" });
      expect(sos).not.toHaveProperty("child");
    }
  });

  it("reads the watch's settings", async () => {
    expect((await call("xplora_watch_settings", { child: "Aino" })).data).toMatchObject({
      silentTimes: [{ from: "08:00", to: "14:00", days: ["mon", "tue", "wed", "thu", "fri"], on: false }, { from: "21:00", to: "07:00" }],
      alarms: [{ name: "Wake up", at: "07:00", on: true }, { at: "17:00", days: ["tue"], on: false }],
      safeZones: [],
      contacts: [{ name: "Parent", guardian: true }, { name: "Granny", number: "+358 400000002" }],
    });
  });
});

describe("sending and changing", () => {
  const hello = { child: "Aino", text: "Come home" };

  it("sends once, and never again when the answer is lost", async () => {
    expect((await call("xplora_send_message", hello)).data).toEqual({ done: "Sent to Aino: Come home" });
    expect((await call("xplora_messages", { child: "Aino" })).data["messages"].at(-1)).toMatchObject({ from: "you", text: "Come home" });
    f.xplora.failNext = (name) => (name === "SendChatText" ? "drop" : undefined);
    const lost = await call("xplora_send_message", hello);
    expect(lost).toMatchObject({ error: true, text: expect.stringContaining("don't do it again") });
    expect(f.xplora.count("SendChatText")).toBe(2);
  });

  it("doesn't invite sending twice when this server restarts before it hears the answer", async () => {
    const real = f.account.request.bind(f.account);
    const restart = new Error("Durable Object reset because its code was updated.");
    const lost = (name: string, sent: boolean) =>
      void (f.account.request = async (...a) => {
        if (a[0] !== name) return real(...a);
        if (sent) await real(...a);
        throw restart;
      });
    lost("sendText", true);
    expect((await call("xplora_send_message", hello)).text).toMatch(/may have gone through: don't do it again\. Look in xplora_messages/);
    expect(kid("Aino").chats.filter((c) => c.data["text"] === "Come home")).toHaveLength(1);
    lost("addAlarm", true);
    expect((await call("xplora_alarm", { child: "Aino", action: "add", at: "07:15", days: ["mon"] })).text).toMatch(/don't do it again\. Look in xplora_watch_settings/);
    // Nothing was sent yet: trying again is right
    lost("devices", false);
    expect((await call("xplora_send_message", hello)).text).toContain("Try again");
    f.account.request = real;
    const limit = f.vault.rateLimit.bind(f.vault);
    f.vault.rateLimit = (bucket, ...rest) => (bucket === "messages" ? Promise.reject(restart) : limit(bucket, ...rest));
    expect((await call("xplora_send_message", hello)).text).toContain("Try again");
    expect(f.xplora.count("SendChatText")).toBe(1);
  });

  it("says to try again after a question that got no answer, but not after a change", async () => {
    f.xplora.failNext = (name) => (name === "SendChatText" ? "drop" : undefined);
    const { text } = await call("xplora_send_message", hello);
    expect(text).toMatch(/may have gone through: don't do it again/);
    expect(text).not.toMatch(/try again/i);
    f.xplora.failNext = () => ({ status: 502, body: "<html>" });
    expect((await call("xplora_messages", { child: "Aino" })).text).toBe("Xplora didn't give a readable answer. Try again in a few minutes.");
  });

  it("changes silent times", async () => {
    const change = async (args: object) => (await call("xplora_silent_time", { child: "Eero", ...args })).data["done"];
    expect(await change({ action: "add", from: "21:00", to: "07:30", days: ["sun", "sat"] })).toContain("Added");
    expect(kid("Eero").silent[1]).toMatchObject({ start: 1260, end: 450, weekRepeat: "1000001", status: "ENABLE" });
    expect(await change({ action: "on", id: "silent-3" })).toContain("Turned on");
    expect(kid("Eero").silent[0]).toMatchObject({ status: "ENABLE" });
    expect(await change({ action: "change", id: "silent-3", to: "15:00" })).toContain("Changed");
    expect(f.xplora.asked.at(-1)).toMatchObject({ name: "ModifySilentTime", variables: { silentId: "silent-3", start: 480, end: 900, weekRepeat: "0111110" } });
    expect(await change({ action: "remove", id: "silent-3" })).toContain("Removed");
    expect(kid("Eero").silent).toHaveLength(1);
    expect((await call("xplora_silent_time", { child: "Eero", action: "remove", id: "silent-1" })).error).toBe(true);
    expect(kid("Aino").silent).toHaveLength(2);
  });

  it("tells apps which tools change something", async () => {
    const { tools } = await client.listTools();
    expect(tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name).sort()).toEqual(["xplora_alarm", "xplora_mark_read", "xplora_safe_zone", "xplora_school_mode_now", "xplora_send_message", "xplora_silent_time"]);
    expect(tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual(["xplora_alarm", "xplora_locate_now", "xplora_mark_read", "xplora_safe_zone", "xplora_school_mode_now", "xplora_send_message", "xplora_silent_time"]);
  });
});

describe("the map", () => {
  it("comes with the tools that answer with places, and may load images from this server only", async () => {
    const { tools } = await client.listTools();
    const shown = tools.filter((t) => (t._meta?.["ui"] as { resourceUri?: string } | undefined)?.resourceUri);
    expect(shown.map((t) => t.name).sort()).toEqual(["xplora_locate_now", "xplora_location_history", "xplora_where"]);
    const uri = (shown[0]!._meta!["ui"] as { resourceUri: string }).resourceUri;
    const [view] = (await client.readResource({ uri })).contents as unknown as [{ mimeType: string; text: string; _meta: Record<string, any> }];
    expect(view.mimeType).toBe("text/html;profile=mcp-app");
    expect(view._meta["ui"].csp).toEqual({ resourceDomains: [ORIGIN], connectDomains: [] });
    // Names come from other people
    expect(view.text).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
    expect(view.text).not.toMatch(/(src|href)="http/);
  });

  it("gets its image address beside the answer, not in it", async () => {
    const r = await client.callTool({ name: "xplora_where", arguments: {} });
    expect(r._meta?.["xplora/tiles"]).toMatch(new RegExp(`^${ORIGIN}/tiles/[\\w.-]+$`));
    expect(JSON.stringify([r.content, r.structuredContent])).not.toContain("/tiles/");
  });
});

it("sends the user to setup when there's no login", async () => {
  await f.account.forgetLogin();
  expect(await call("xplora_where")).toMatchObject({ error: true, text: expect.stringContaining(`${ORIGIN}/setup`) });
});

it("tells assistants to be proactive, and forbids no routine", async () => {
  const { tools } = await client.listTools();
  const guide = readFileSync(fileURLToPath(new URL("../docs/muse.md", import.meta.url).href), "utf8").replace(/\s+/g, " ");
  // A list of allowed tools made at setup leaves out what an update adds
  expect(guide).not.toMatch(/allow-?list|\ballow\s+(these|it|them|all|the)\b/i);
  for (const text of [client.getInstructions()!, guide]) expect(text).toMatch(/be proactive.*own initiative.*30 minutes/is);
  for (const text of [client.getInstructions()!, guide, ...tools.map((x) => x.description!)]) expect(text).not.toMatch(/not for routines|only when the user|just asked|in a loop/i);
  // Whether an app asks before it changes something is up to the app
  for (const { description, annotations } of tools) if (!annotations?.readOnlyHint) expect(description).not.toMatch(/ask(ing)? (the user )?first|confirm/i);
});
