/** What `npx -y xplora-mcp-app` would run: the package as npm would publish it, against the emulated Xplora. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Browser, PIN } from "../e2e/browser.js";
import { outside } from "../emulator/outside.js";
import { EMAIL, PASSWORD, TIME_ZONE, XploraEmulator } from "../emulator/xplora.js";
import { computer, until } from "./support/computer.js";

const packed = mkdtempSync(join(tmpdir(), "packed-"));
let command: string;

beforeAll(() => {
  execFileSync("npm", ["pack", "--silent", "--pack-destination", packed], { stdio: "pipe" });
  execFileSync("tar", ["-xzf", join(packed, readdirSync(packed)[0]!), "-C", packed]);
  command = join(packed, "package", JSON.parse(readFileSync(join(packed, "package", "package.json"), "utf8")).bin["xplora-mcp-app"]);
}, 60_000);
afterAll(() => rmSync(packed, { recursive: true, force: true }));

async function home() {
  const xplora = new XploraEmulator();
  const { strays, answer } = outside(xplora);
  const mine = await computer(command, answer);
  return { xplora, strays, mine };
}

/** Runs `setup`, and does there what it asks for. */
async function setUp(mine: Awaited<ReturnType<typeof computer>>, env?: Record<string, string>) {
  await mine.run(["setup"], env);
  const { origin } = new URL(await mine.opened());
  const owner = new Browser(origin);
  await owner.submit("/setup", { "new-pin": PIN, again: PIN });
  await logIn(owner);
  return { origin, owner };
}

/** The city isn't asked for: it's this computer's, which can be anywhere. */
async function logIn(owner: Browser) {
  expect((await owner.submit("/setup", { action: "login", account: EMAIL, password: PASSWORD })).html).toContain("You&#39;re logged in to Xplora");
  expect((await owner.submit("/setup", { action: "time", city: "Helsinki" })).html).toContain("Helsinki, now");
}

async function ask(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const content = r.content as { type: string; text: string }[];
  return { error: Boolean(r.isError), text: content.find((c) => c.type === "text")?.text ?? "", data: (r.structuredContent ?? {}) as Record<string, any>, _meta: r._meta };
}

it("is a small package that brings nothing else along", () => {
  const pkg = JSON.parse(readFileSync(join(packed, "package", "package.json"), "utf8"));
  expect([pkg.name, pkg.private, pkg.dependencies]).toEqual(["xplora-mcp-app", undefined, undefined]);
  const files = readdirSync(join(packed, "package"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  expect(files.map((f) => f.name).sort()).toEqual(["LICENSE", "LICENSES.txt", "README.md", "daemon.js", "index.js", "package.json"]);
});

/** Each step goes on from the one before. */
describe("on the owner's computer", { timeout: 20_000 }, () => {
  let xplora: XploraEmulator;
  let strays: string[];
  let mine: Awaited<ReturnType<typeof computer>>;
  let origin: string;
  let owner: Browser;
  let app: Client;

  beforeAll(async () => void ({ xplora, strays, mine } = await home()));
  afterAll(() => mine?.remove());

  it("opens the setup page, and says nothing else in the terminal", async () => {
    const { code, stdout, stderr } = await mine.run(["setup"]);
    expect([code, stderr]).toEqual([0, ""]);
    expect(await mine.opened()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/setup$/);
    expect(stdout).toContain(await mine.opened());
    ({ origin } = new URL(await mine.opened()));
    owner = new Browser(origin);
  });

  it("asks for a new PIN first, then for the Xplora login, and for that PIN from then on", async () => {
    expect((await owner.open("/setup")).html).toContain("Choose a PIN");
    expect((await owner.submit("/setup", { action: "pin", pin: PIN })).html).toContain("Use at least 6");
    expect((await owner.submit("/setup", { "new-pin": PIN, again: PIN })).status).toBe(303);
    // From another tab, whichever PIN it is: whether it's the right one is only for the limited form to say
    for (const pin of ["999999", PIN]) expect((await owner.submit("/setup", { "new-pin": pin, again: pin })).html).toContain("You already have a PIN. Enter the first one you chose.");
    expect((await owner.open("/setup")).html).toContain("Log in to Xplora");
    await logIn(owner);
    expect((await owner.open("/setup")).html).not.toMatch(/Assistants|Updates|Cloudflare/);

    owner = new Browser(origin);
    expect((await owner.open("/setup")).html).toContain("Your PIN");
    expect((await owner.submit("/setup", { action: "pin", pin: "000000" })).html).toContain("isn&#39;t right");
    expect((await owner.submit("/setup", { action: "pin", pin: PIN })).html).toContain("Helsinki, now");
  });

  it("keeps the login unreadable", () => {
    const file = readFileSync(join(mine.dir, "data.sqlite")).toString("latin1");
    for (const secret of [EMAIL, PASSWORD, "passwordMd5"]) expect(file).not.toContain(secret);
  });

  it("answers every assistant with one Xplora sign-in, and prints nothing but MCP", async () => {
    const both = await Promise.all([mine.assistant(), mine.assistant()]);
    const answers = await Promise.all(both.map(({ client }) => ask(client, "xplora_where")));
    expect(answers.map((a) => a.data["children"].length)).toEqual([2, 2]);
    expect([xplora.signIns, both.flatMap((a) => a.noise)]).toEqual([1, []]);
    app = both[0]!.client;
  });

  it("serves its own media and map images, and leads the start page to setup", async () => {
    const video = (await ask(app, "xplora_messages", { child: "Eero" })).data["messages"].find((m: any) => m.kind === "video");
    const link = /https?:\S+\/media\/\S+/.exec((await ask(app, "xplora_open_media", { child: "Eero", messageId: video.messageId, kind: "video" })).text)![0];
    expect(link.startsWith(origin)).toBe(true);
    const media = await fetch(link);
    expect([media.status, media.headers.get("content-type")]).toEqual([200, "video/mp4"]);
    const image = await fetch(`${(await ask(app, "xplora_where"))._meta!["xplora/tiles"]}/15/18654/9480.png`);
    expect([image.status, image.headers.get("content-type")]).toEqual([200, "image/png"]);
    const start = await fetch(`${origin}/`);
    expect([start.url, start.status]).toEqual([`${origin}/setup`, 200]);
  });

  it("has none of the pages for connecting an app", async () => {
    for (const path of ["/mcp", "/authorize", "/token", "/register", "/muse.md", "/.well-known/oauth-authorization-server"]) expect([path, (await owner.open(path)).status]).toEqual([path, 404]);
  });

  it("says how to get a new PIN here after too many wrong ones", async () => {
    let html = "";
    for (let i = 0; i < 6; i++) ({ html } = await owner.submit("/setup", { action: "pin", pin: "000000" }));
    expect(html).toContain("Too many wrong PINs");
    expect(html).toContain("npx -y xplora-mcp-app reset");
    expect(html).not.toContain("Cloudflare");
  });

  it("starts over after a reset", async () => {
    expect(await mine.run(["reset"])).toMatchObject({ code: 0, stderr: "" });
    const { client } = await mine.assistant();
    const refused = await ask(client, "xplora_where");
    expect(refused.error).toBe(true);
    const link = /http:\S+\/setup/.exec(refused.text)![0];
    expect(await (await fetch(link)).text()).toContain("Choose a PIN");
  });

  it("never reached anything but Xplora and the map", () => {
    expect(strays).toEqual([]);
  });
});

it("stays to take something off a watch, or does it when it's next started", { timeout: 30_000 }, async () => {
  const { xplora, mine } = await home();
  try {
    const briefly = { LOCAL_LINGER_MS: "300" };
    // Connected first, or the server could end while it's being set up
    const { client } = await mine.assistant(briefly);
    await setUp(mine, briefly);
    const clock = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(Date.now() + ms);
    const eero = xplora.kids[1]!;
    for (const [name, args] of [["xplora_school_mode_now", { action: "start", until: clock(3_600_000) }], ["xplora_alarm", { action: "add", once: true, at: clock(7_200_000) }]] as const) {
      const { error, text } = await ask(client, name, { child: "Eero", ...args });
      expect(error).toBe(false);
      expect(text).toContain("If this computer is asleep then");
    }
    expect([eero.silent.length, eero.alarms.length]).toEqual([2, 1]);
    await client.close();
    await new Promise((r) => setTimeout(r, 1500));
    expect(await mine.running()).toBe(true);

    await mine.crash();
    const later = await mine.assistant({ ...briefly, TEST_AHEAD_MS: String(8 * 86_400_000) });
    await until(() => eero.silent.length === 1 && eero.alarms.length === 0);
    await later.client.close();
    await until(async () => !(await mine.running()));
  } finally {
    await mine.remove();
  }
});
