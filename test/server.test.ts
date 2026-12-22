import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { family, login } from "./support/family.js";

const ORIGIN = "https://xplora.example.workers.dev";

let f: ReturnType<typeof family>;
let client: Client;
let slept: number;

async function connect() {
  slept = 0;
  const server = createServer({
    origin: ORIGIN,
    version: "0",
    sealer: f.sealer,
    account: {
      request: (...a) => f.account.request(...a),
      loginInfo: () => f.account.loginInfo(),
      settings: () => f.vault.settings(),
      rateLimit: (...a) => f.vault.rateLimit(...a),
    },
    sleep: async (ms) => {
      slept += ms;
      f.clock.now += ms;
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
}

beforeEach(async () => {
  f = family();
  await f.account.saveLogin(login());
  await connect();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const content = r.content as { type: string; text?: string; mimeType?: string }[];
  return { error: Boolean(r.isError), text: content.find((c) => c.type === "text")?.text ?? "", content, data: (r.structuredContent ?? {}) as Record<string, any> };
}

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
    expect(await children()).toMatchObject([{ schoolMode: { switchedOn: false, activeNow: false } }, { schoolMode: { switchedOn: true, activeNow: true, until: "00:00" } }]);
    expect((await call("xplora_watch_settings", { child: "Eero" })).data).toMatchObject({ schoolMode: { activeNow: true }, silentTimes: [{ on: true }] });
    f.clock.now += 61_000;
    f.xplora.failNext = (name) => (name === "SlientTimes" ? "drop" : undefined);
    const without = await children();
    expect(without).toHaveLength(2);
    expect(without[0]).toMatchObject({ child: "Aino", position: { lat: 60.17 } });
    expect(without[0]).not.toHaveProperty("schoolMode");
  });

  it("finds a child by part of the name, and says who there is otherwise", async () => {
    expect((await call("xplora_where", { child: "ain" })).data["children"]).toHaveLength(1);
    expect((await call("xplora_where", { child: "Zoe" })).text).toContain("Aino, Eero");
    expect((await call("xplora_messages")).text).toContain("Which child? Aino, Eero");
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
    expect(slept).toBeLessThan(45_000);
  });

  it("stops waiting when every watch has answered", async () => {
    await call("xplora_locate_now");
    expect(slept).toBe(14_000);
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
    await connect();
    kid("Eero").zones = [{ id: "z2", name: "Home", lat: "60.19", lng: "24.94", rad: 200, address: "" }];
    expect((await call("xplora_location_history", { child: "Eero", date: "2026-12-21" })).data["stays"]).toMatchObject([
      { from: "2026-12-21T11:40+02:00", to: "2026-12-21T11:50+02:00", near: "Home", fixes: 2 },
      { from: "2026-12-21T12:00+02:00", fixes: 1 },
    ]);
    expect((await call("xplora_location_history", { child: "Eero", date: "2026-12-01" })).data["stays"]).toEqual([]);
    expect(f.xplora.asked.at(-1)!.variables["date"]).toBe(Date.UTC(2026, 11, 1, 10) / 1000);
  });
});

describe("what reaches them", () => {
  it("lists the chat of an older watch oldest first, with stickers as emoji", async () => {
    const { data } = await call("xplora_messages", { child: "Aino" });
    expect(data["messages"]).toMatchObject([
      { from: "Aino", kind: "photo", messageId: expect.any(String) },
      { from: "you", kind: "sticker", sticker: "👍" },
      { from: "Aino", sticker: "😄" },
      { from: "Aino", sticker: "😍" },
    ]);
    expect(JSON.stringify(data["messages"])).not.toContain("unread");
  });

  it("lists the chat of a newer watch, with what's unread", async () => {
    const { data } = await call("xplora_messages", { child: "Eero" });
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
      { child: "Eero", event: "call", with: "Granny", answered: false },
      { child: "Aino", event: "call", with: "Granny", answered: true, seconds: 75 },
      { event: "call", with: "Parent", answered: true },
      { event: "call", answered: true },
      { child: "Eero", event: "low battery", batteryPercent: 12 },
      { event: "watch turned on", text: "Eero's watch is on" },
      { event: "watch turned off" },
      { child: "Aino", event: "watch turned on" },
    ]);
    expect(data["notifications"][6]).not.toHaveProperty("place");
    expect((await call("xplora_notifications", { child: "Eero" })).data["notifications"]).toHaveLength(5);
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

  it("is refused until the owner turns it on", async () => {
    expect(await call("xplora_send_message", hello)).toMatchObject({ error: true, text: expect.stringContaining(`${ORIGIN}/setup`) });
    expect(await call("xplora_silent_time", { child: "Aino", action: "on", id: "silent-1" })).toMatchObject({ error: true });
    expect(f.xplora.count("SendChatText") + f.xplora.count("SetEnableSilentTime")).toBe(0);
  });

  it("sends once, and never again when the answer is lost", async () => {
    await f.vault.saveSettings({ writes: true });
    expect((await call("xplora_send_message", hello)).data).toEqual({ done: "Sent to Aino: Come home" });
    expect((await call("xplora_messages", { child: "Aino" })).data["messages"].at(-1)).toMatchObject({ from: "you", text: "Come home" });
    f.xplora.failNext = (name) => (name === "SendChatText" ? "drop" : undefined);
    const lost = await call("xplora_send_message", hello);
    expect(lost).toMatchObject({ error: true, text: expect.stringContaining("don't do it again") });
    expect(f.xplora.count("SendChatText")).toBe(2);
  });

  it("changes silent times", async () => {
    await f.vault.saveSettings({ writes: true });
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
    expect(tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name).sort()).toEqual(["xplora_send_message", "xplora_silent_time"]);
    expect(tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual(["xplora_locate_now", "xplora_send_message", "xplora_silent_time"]);
  });
});

it("sends the user to setup when there's no login", async () => {
  await f.account.forgetLogin();
  expect(await call("xplora_where")).toMatchObject({ error: true, text: expect.stringContaining(`${ORIGIN}/setup`) });
});
