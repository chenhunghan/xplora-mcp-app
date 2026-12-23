/**
 * The same questions to the deployed server (in Cloudflare's local runtime) and
 * to the command on the owner's computer, each with a family of its own that
 * starts out the same. Whatever they answer has to be the same.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { options } from "../../scripts/build-local.mjs";
import { outside } from "../emulator/outside.js";
import { EMAIL, PASSWORD, TIME_ZONE, XploraEmulator } from "../emulator/xplora.js";
import { computer } from "../local/support/computer.js";
import { Browser, connectApp, PIN } from "./browser.js";
import { startWorker } from "./worker.js";

/** Said only on a computer, which can be off when something has to be taken off a watch */
const NOTE = / \(Xplora would repeat it every week, so this server takes it off the watch afterwards\. If this computer is asleep then, it does so on waking up; if it's off, when an assistant next uses this server\.\)/;

interface Side {
  origin: string;
  owner: Browser;
  app: Client;
  xplora: XploraEmulator;
}

describe("the deployed server and the one on the owner's computer", { timeout: 40_000 }, () => {
  const built = mkdtempSync(join(tmpdir(), "built-"));
  let sides: [Side, Side];
  let stop: () => Promise<unknown>;

  beforeAll(async () => {
    // Its clock stands still, so both have the same times in their answers
    const now = Date.now();
    const [one, other] = [new XploraEmulator(() => now), new XploraEmulator(() => now)];
    Object.assign(other, structuredClone({ kids: one.kids, feed: one.feed }));
    for (const x of [one, other]) x.locateMs = 0;

    const [worker, mine] = await Promise.all([startWorker(one), build({ ...options, outdir: built }).then(() => computer(join(built, "index.js"), outside(other).answer))]);
    stop = () => Promise.all([worker.stop(), mine.remove()]);
    const deployed = new Browser(worker.origin);
    await mine.run(["setup"]);
    const { origin } = new URL(await mine.opened());
    const local = new Browser(origin);
    await local.submit("/setup", { "new-pin": PIN, again: PIN });
    // Connecting to the deployed one needs a login; without it, both start out the same
    const app = await connectApp(worker.origin, deployed, { account: EMAIL, password: PASSWORD });
    await deployed.submit("/setup", { action: "pin", pin: PIN });
    await deployed.submit("/setup", { action: "forget" });
    one.asked = [];
    sides = [
      { origin: worker.origin, owner: deployed, app, xplora: one },
      { origin, owner: local, app: (await mine.assistant()).client, xplora: other },
    ];
  }, 60_000);
  afterAll(async () => {
    await stop?.();
    rmSync(built, { recursive: true, force: true });
  });

  /** What both say, with the address of their own pages left out, and the sealed part of links, which is never the same twice */
  const both = async <T>(what: (side: Side) => Promise<T>): Promise<[T, T]> => {
    const answers = await Promise.all(
      sides.map(async (side) => {
        const text = JSON.stringify(await what(side)).replaceAll(side.origin, "<server>");
        return JSON.parse(text.replace(/(<server>\/(?:media|tiles)\/)[\w.-]+/g, "$1<sealed>")) as T;
      }),
    );
    return answers as [T, T];
  };
  const asked = new Set<string>();
  const call = (name: string, args: Record<string, unknown> = {}) => {
    asked.add(name);
    return both(({ app }) => app.callTool({ name, arguments: args }).catch((err: unknown) => ({ thrown: String(err) })));
  };
  const same = async (name: string, args?: Record<string, unknown>) => {
    const [deployed, local] = await call(name, args);
    expect(local, name).toEqual(deployed);
    return local as { isError?: boolean; content: { type: string; text: string }[]; structuredContent: Record<string, any>; thrown?: string };
  };

  it("introduce themselves and their tools the same way", async () => {
    const [deployed, local] = await both(async ({ app }) => ({
      server: app.getServerVersion(),
      instructions: app.getInstructions(),
      capabilities: app.getServerCapabilities(),
      tools: await app.listTools(),
      resources: await app.listResources(),
      map: await app.readResource({ uri: "ui://xplora-mcp-app/map.html" }),
    }));
    expect(local).toEqual(deployed);
    expect(local.tools.tools).toHaveLength(14);
    expect(local.map.contents[0]!._meta).toMatchObject({ ui: { csp: { resourceDomains: ["<server>"] } } });
  });

  it("send the owner to the same place while there's no login", async () => {
    expect((await same("xplora_where")).content[0]!.text).toContain("<server>/setup");
    expect((await same("xplora_send_message", { child: "Aino", text: "hi" })).isError).toBe(true);
  });

  it("have the same settings, but for the assistants, and what to do about a forgotten PIN", async () => {
    const pages = async (step: (owner: Browser, origin: string) => ReturnType<Browser["open"]>) => {
      const answers = await both(({ owner, origin }) => step(owner, origin));
      const [deployed, local] = answers.map(({ status, html }) => ({
        status,
        html: html
          .replace(/<a class="pick" href="\/setup\?show=assistants">.*?<\/a>/s, "")
          .replace(/(?<=Forgot your PIN\? ).*?(?= If you're asked)/s, "")
          .replace("your own server", "this computer")
          .replace(/\d\d:\d\d/g, "<now>"),
      }));
      expect(local).toEqual(deployed);
      return local!.html;
    };
    const login = { action: "login", account: EMAIL, password: PASSWORD };
    expect(await pages((_, origin) => new Browser(origin).open("/setup"))).toContain("Your PIN");
    expect(await pages((_, origin) => new Browser(origin).submit("/setup", { action: "pin", pin: "000000" }))).toContain("isn&#39;t right");
    expect(await pages((o) => o.submit("/setup", login))).toContain("You&#39;re logged in to Xplora");
    expect(await pages((o) => o.submit("/setup", { action: "time", city: "Helsinki" }))).toContain("Helsinki, now");
    // Until then each had the time zone of where it is, and told Xplora so
    for (const { xplora } of sides) xplora.asked = [];
    expect(await pages((o) => o.submit("/setup", { ...login, password: "wrong" }))).toContain("accept that password");
    expect(await pages((o) => o.submit("/setup", login))).toContain("You&#39;re logged in to Xplora");
    for (const show of ["login", "again", "remove", "time"]) await pages((o) => o.open(`/setup?show=${show}`));
  });

  it("read the same", async () => {
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    for (const [name, args] of [
      ["xplora_where"],
      ["xplora_where", { child: "nobody" }],
      ["xplora_where", { child: 7 }],
      ["xplora_locate_now", { child: "Aino" }],
      ["xplora_location_history", { child: "Aino" }],
      ["xplora_location_history", { child: "Eero", date: day }],
      ["xplora_location_history", { child: "Eero", date: "2999-01-01" }],
      ["xplora_steps", { days: 3 }],
      ["xplora_messages", { child: "Aino" }],
      ["xplora_messages", { child: "Eero", limit: 2, skip: 1 }],
      ["xplora_messages"],
      ["xplora_notifications"],
      ["xplora_watch_settings", { child: "Aino" }],
      ["no_such_tool"],
    ] as [string, Record<string, unknown>?][]) await same(name, args);
  });

  it("open the same photos, voice messages and videos", async () => {
    const messages = (await same("xplora_messages", { child: "Eero" })).structuredContent["messages"] as { messageId: string; kind: string }[];
    for (const { messageId, kind } of messages.filter((m) => ["photo", "voice", "video"].includes(m.kind))) {
      expect((await same("xplora_open_media", { child: "Eero", messageId, kind })).content.at(-1)!.text).toContain("<server>/media/<sealed>");
      const [deployed, local] = await both(async ({ app, origin }) => {
        const { content } = await app.callTool({ name: "xplora_open_media", arguments: { child: "Eero", messageId, kind } });
        const res = await fetch(new RegExp(`${origin}/media/\\S+`).exec((content as { text: string }[]).at(-1)!.text)![0]);
        const headers = ["content-type", "content-disposition", "content-security-policy", "x-content-type-options", "referrer-policy", "cache-control"].map((h) => res.headers.get(h));
        return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()).toString("base64") };
      });
      expect(local).toEqual(deployed);
      expect(local.status).toBe(200);
    }
  });

  it("send and change the same", async () => {
    const child = "Aino";
    for (const [name, args] of [
      ["xplora_send_message", { child, text: "Come home" }],
      ["xplora_send_message", { child }],
      ["xplora_mark_read", { child: "Eero" }],
      ["xplora_silent_time", { child, action: "add", from: "20:00", to: "21:00", days: ["fri"] }],
      ["xplora_silent_time", { child, action: "on", id: "silent-1" }],
      ["xplora_alarm", { child, action: "change", id: "alarm-1", at: "07:15" }],
      ["xplora_alarm", { child, action: "remove", id: "alarm-2" }],
      ["xplora_safe_zone", { child, action: "add", name: "School", here: true }],
      ["xplora_school_mode_now", { child, action: "stop" }],
    ] as [string, Record<string, unknown>][]) await same(name, args);
  });

  it("say the same about what they take off a watch later, but for the computer that may be off", async () => {
    const clock = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(Date.now() + ms);
    for (const [name, args] of [
      ["xplora_school_mode_now", { action: "start", until: clock(3_600_000) }],
      ["xplora_alarm", { action: "add", once: true, at: clock(7_200_000) }],
    ] as const) {
      const [deployed, local] = (await call(name, { child: "Aino", ...args })).map((r) => JSON.stringify(r));
      expect(local).toMatch(NOTE);
      expect(local!.replaceAll(new RegExp(NOTE, "g"), "")).toBe(deployed);
    }
    expect((await same("xplora_watch_settings", { child: "Aino" })).structuredContent["alarms"]).toContainEqual(expect.objectContaining({ removedByItself: true }));
    await same("xplora_school_mode_now", { child: "Aino", action: "stop" });
  });

  it("stop at the same number of messages", async () => {
    const texts: string[] = [];
    while (texts.length < 25 && !texts.at(-1)?.includes("limit")) texts.push((await same("xplora_send_message", { child: "Aino", text: "hi" })).content[0]!.text);
    expect(texts).toHaveLength(20);
  });

  it("asked Xplora the same things, and every tool was tried", async () => {
    const [deployed, local] = sides.map(({ xplora }) => xplora.asked.map((a) => JSON.stringify(a)).sort());
    expect(local).toEqual(deployed);
    expect([...asked].filter((name) => name !== "no_such_tool").sort()).toEqual((await sides[0].app.listTools()).tools.map((t) => t.name).sort());
  });
});
