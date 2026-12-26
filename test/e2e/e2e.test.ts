import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL, PASSWORD } from "../emulator/xplora.js";
import { Browser, connectApp, PIN } from "./browser.js";
import { startWorker } from "./worker.js";

/** Each step goes on from the one before. */
describe("the deployed server, against the emulated Xplora", { timeout: 30_000 }, () => {
  let worker: Awaited<ReturnType<typeof startWorker>>;
  let owner: Browser;
  let app: Client;
  let locating: ReturnType<typeof call>;

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await app.callTool({ name, arguments: args });
    const content = r.content as { type: string; text: string }[];
    return { error: Boolean(r.isError), content, text: content.find((c) => c.type === "text")?.text ?? "", data: (r.structuredContent ?? {}) as Record<string, any> };
  };
  const signIn = (password: string) => owner.submit("/setup", { action: "login", account: EMAIL, password });

  beforeAll(async () => {
    worker = await startWorker();
    owner = new Browser(worker.origin);
  }, 60_000);
  afterAll(() => worker?.stop());

  it("lets an app in only through the PIN, and takes the Xplora login on the way", async () => {
    expect((await fetch(`${worker.origin}/mcp`, { method: "POST" })).status).toBe(401);
    app = await connectApp(worker.origin, owner, { account: EMAIL, password: PASSWORD });
    expect((await app.listTools()).tools).toHaveLength(14);
    expect(worker.xplora.signIns).toBe(1);
  });

  it("speaks the newest protocol, and the old one to an app that knows no other", async () => {
    expect(app.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    const older = await connectApp(worker.origin, owner, undefined, "legacy");
    expect(older.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect((await older.listTools()).tools).toEqual((await app.listTools()).tools);
  });

  it("changes settings only behind the PIN", async () => {
    expect((await signIn(PASSWORD)).html).toContain("Enter your PIN again");
    expect((await owner.submit("/setup", { action: "pin", pin: "000000" })).html).toContain("isn&#39;t right");
    expect((await owner.submit("/setup", { action: "pin", pin: PIN })).html).toContain("End-to-end test (on a computer)");
    expect((await signIn("wrong")).html).toContain("accept that password");
    const saved = (await signIn(PASSWORD)).html;
    expect(saved).toContain("You&#39;re logged in to Xplora");
    expect(saved).not.toContain(EMAIL);
    expect((await owner.submit("/setup", { action: "time", city: "Helsinki" })).html).toContain("Helsinki, now");
  });

  it("answers with the same sign-in after a restart", async () => {
    const before = worker.xplora.signIns;
    expect((await call("xplora_where")).data["children"]).toHaveLength(2);
    await worker.restart();
    expect((await call("xplora_messages", { child: "Aino" })).data["messages"]).toHaveLength(4);
    expect(worker.xplora.signIns).toBe(before);
    // Waits as long as it would for a real watch, so the steps in between don't wait for it
    locating = call("xplora_locate_now", { child: "Aino" });
  });

  it("reads everything else there is to read", async () => {
    const [notifications, settings, history] = await Promise.all([call("xplora_notifications"), call("xplora_watch_settings", { child: "Eero" }), call("xplora_location_history", { child: "Eero", date: new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10) })]);
    expect(notifications.data["notifications"]).toHaveLength(9);
    expect(settings.data["contacts"]).toHaveLength(3);
    expect([history.error, history.data["stays"]]).toEqual([false, []]);
  });

  it("opens media from its link, and nothing from a made-up one", async () => {
    const video = (await call("xplora_messages", { child: "Eero" })).data["messages"].find((m: any) => m.kind === "video");
    const { text } = await call("xplora_open_media", { child: "Eero", messageId: video.messageId, kind: "video" });
    const link = /https?:\S+\/media\/\S+/.exec(text)![0];
    const res = await fetch(link);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "video/mp4", "no-store"]);
    expect(Buffer.from(await res.arrayBuffer()).toString("latin1")).toContain("ftyp3gp4");
    const changed = link.slice(0, -4) + (link.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect((await fetch(changed)).status).toBe(404);
  });

  it("shows a map with images from this server", async () => {
    const { _meta } = await app.callTool({ name: "xplora_where", arguments: {} });
    const tiles = String(_meta?.["xplora/tiles"]);
    expect(tiles.startsWith(`${worker.origin}/tiles/`)).toBe(true);
    const image = await fetch(`${tiles}/15/18654/9480.png`);
    expect([image.status, image.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect((await fetch(`${worker.origin}/tiles/made-up/15/18654/9480.png`)).status).toBe(404);
    const { contents } = await app.readResource({ uri: "ui://xplora-mcp-app/map.html" });
    expect((contents[0] as { text: string }).text).toContain("ui/initialize");
  });

  it("sends a message", async () => {
    const hello = { child: "Aino", text: "Come home" };
    expect((await call("xplora_send_message", hello)).text).toContain("Sent to Aino");
    expect(worker.xplora.asked.filter((a) => a.name === "SendChatText").map((a) => a.variables)).toEqual([{ uid: "kid-1", text: "Come home" }]);
  });

  it("changes silent times", async () => {
    const change = (args: object) => call("xplora_silent_time", { child: "Aino", ...args });
    const last = () => worker.xplora.kids[0]!.silent.at(-1);
    expect((await change({ action: "add", from: "20:00", to: "21:00", days: ["fri"] })).error).toBe(false);
    const { id } = last()!;
    for (const args of [{ action: "off" }, { action: "change", to: "21:30" }]) expect((await change({ id, ...args })).error).toBe(false);
    expect(last()).toMatchObject({ start: 1200, end: 1290, weekRepeat: "0000010", status: "DISABLE" });
    expect((await change({ id, action: "remove" })).error).toBe(false);
    expect(worker.xplora.kids[0]!.silent).toHaveLength(2);
  });

  it("puts a watch in school mode for now, and ends it early", async () => {
    const now = (args: object) => call("xplora_school_mode_now", { child: "Eero", ...args });
    const until = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit" }).format(Date.now() + 3_600_000);
    expect((await now({ action: "start", until })).text).toContain(`until ${until}`);
    expect(worker.xplora.kids[1]!.silent).toHaveLength(2);
    expect((await now({ action: "stop" })).error).toBe(false);
    expect(worker.xplora.kids[1]!.silent).toHaveLength(1);
  });

  it("gets a fresh position from a watch that takes ten seconds", async () => {
    expect((await locating).data["children"]).toMatchObject([{ child: "Aino", fresh: true, position: { source: "gps", minutesAgo: 0 } }]);
  });

  it("still changes things after a restart", async () => {
    await worker.restart();
    expect((await call("xplora_silent_time", { child: "Aino", action: "on", id: "silent-1" })).text).toContain("Turned on");
  });

  it("tells Muse how to connect, with this server's address", async () => {
    const guide = await (await fetch(`${worker.origin}/muse.md`)).text();
    expect(guide).toContain(`https://${new URL(worker.origin).host}/mcp`);
    expect(guide).not.toContain("<host>");
    // The server gives the list of tools: one in the guide misses what an update adds
    for (const { name } of (await app.listTools()).tools) expect(guide).not.toContain(name);
  });

  it("shows nothing once the login is removed", async () => {
    await owner.submit("/setup", { action: "forget" });
    expect(await call("xplora_where")).toMatchObject({ error: true, text: expect.stringContaining("/setup") });
  });

  it("lists the connected app, and turns it away once it's disconnected", async () => {
    const { html } = await owner.open("/setup?show=assistants");
    expect(html.match(/<span>End-to-end test/g)).toHaveLength(1);
    const name = "End-to-end test (on a computer)";
    expect((await owner.open(`/setup?show=disconnect&app=${encodeURIComponent(name)}`)).html).toContain(`Disconnect ${name}?`);
    await owner.submit("/setup", { action: "disconnect", app: name });
    await expect(call("xplora_where")).rejects.toThrow();
  });

  it("never reached anything but Xplora", () => {
    expect(worker.strays).toEqual([]);
  });
});
