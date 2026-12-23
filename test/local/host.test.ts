/** The local server around a made-up project (support/fake-app.ts): what Cloudflare would otherwise take care of. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { version } from "../../package.json";
import { options } from "../../scripts/build-local.mjs";
import { computer, until } from "./support/computer.js";

const built = mkdtempSync(join(tmpdir(), "built-"));
const command = join(built, "index.js");
let mine: Awaited<ReturnType<typeof computer>>;

beforeAll(async () => {
  const fakeApp = resolve("test/local/support/fake-app.ts");
  await build({ ...options, outdir: built, plugins: [{ name: "fake-app", setup: (b) => b.onResolve({ filter: /^\.\/app\.js$/ }, () => ({ path: fakeApp })) }] });
});
afterAll(() => rmSync(built, { recursive: true, force: true }));
beforeEach(async () => void (mine = await computer(command)));
afterEach(() => mine.remove());

async function assistant(extra?: Record<string, string>) {
  const { client, noise } = await mine.assistant(extra);
  const call = async (name: string, arg?: unknown) => JSON.parse((await client.callTool({ name, arguments: { arg } })).content.map((c) => (c.type === "text" ? c.text : "")).join(""));
  return { client, noise, call };
}
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the server process", { timeout: 20_000 }, () => {
  it("is one for assistants that start together, and does one thing at a time", async () => {
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => assistant()));
    expect(new Set(await Promise.all(all.map(async (a) => (await a.call("about")).pid))).size).toBe(1);
    const counted: number[] = (await Promise.all(all.map((a) => a.call("add", 40)))).flat();
    expect(counted.sort((a, b) => a - b)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    await all[0]!.client.close();
    expect(await all[1]!.call("add")).toEqual([201]);
    expect(all.flatMap((a) => a.noise)).toEqual([]);
  });

  it("keeps its data and its address over a crash, for this user only", async () => {
    const a = await assistant();
    await a.call("add");
    const origin = await a.call("origin");
    const gone = new Promise((done) => (a.client.onclose = () => done(true)));
    process.kill((await a.call("about")).pid, "SIGKILL");
    expect(await gone).toBe(true);
    const b = await assistant();
    expect(await b.call("add")).toEqual([2]);
    expect(await b.call("origin")).toBe(origin);
    for (const [file, mode] of [[".", 0o700], ["data.sqlite", 0o600], ["server.sock", 0o700]] as const) expect(statSync(join(mine.dir, file)).mode & 0o777).toBe(mode);
  });

  it("tells the assistant's app when it's gone, and ends quietly when the app closes", async () => {
    const start = () => {
      const child = spawn(process.execPath, [command], { env: mine.env(), stdio: ["pipe", "pipe", "inherit"] });
      const code = new Promise((done) => child.once("exit", done));
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })}\n`);
      return { child, code, ready: new Promise((done) => child.stdout.once("data", done)) };
    };
    const [closed, left] = [start(), start()];
    await Promise.all([closed.ready, left.ready]);
    closed.child.stdin.end();
    expect(await closed.code).toBe(0);
    process.kill((await (await assistant()).call("about")).pid, "SIGKILL");
    expect(await left.code).toBe(1);
  });

  it("ends when nobody needs it, but not before an alarm that's close", async () => {
    const soon = { LOCAL_LINGER_MS: "300" };
    const a = await assistant(soon);
    const { pid } = await a.call("about");
    await a.call("ringIn", 4000);
    await a.client.close();
    await pause(1500);
    expect(alive(pid)).toBe(true);
    await until(() => !alive(pid));
    const b = await assistant(soon);
    expect(await b.call("rung")).toEqual({ times: 1, next: null });
    const next = await b.call("about");
    await b.call("ringIn", 3_600_000);
    await b.client.close();
    await until(() => !alive(next.pid));
  });

  it("stays while its pages are used", async () => {
    const a = await assistant({ LOCAL_LINGER_MS: "1500" });
    const [{ pid }, origin] = [await a.call("about"), await a.call("origin")];
    await a.client.close();
    for (let i = 0; i < 6; i++) {
      await pause(500);
      expect((await fetch(`${origin}/setup`)).status).toBe(200);
    }
    await until(() => !alive(pid));
  });

  it("makes way for a new version once no assistant uses it", async () => {
    const newer = mkdtempSync(join(tmpdir(), "newer-"));
    try {
      for (const file of ["index.js", "daemon.js"]) writeFileSync(join(newer, file), readFileSync(join(built, file), "utf8").replace(new RegExp(`^(var version\\d* = )"${version}"`, "m"), '$1"999.0.0"'));
      const old = await assistant();
      const { pid } = await old.call("about");
      const both = await mine.assistant({}, join(newer, "index.js"));
      const which = async (client: typeof both.client) => JSON.parse(((await client.callTool({ name: "about", arguments: {} })).content[0] as { text: string }).text).pid;
      expect(await which(both.client)).toBe(pid);
      await Promise.all([old.client.close(), both.client.close()]);
      const alone = await mine.assistant({}, join(newer, "index.js"));
      expect(await which(alone.client)).not.toBe(pid);
      expect(alive(pid)).toBe(false);
    } finally {
      rmSync(newer, { recursive: true, force: true });
    }
  });

  it("forgets everything on reset, running or not", async () => {
    const secret = "something private";
    const kept = () => ["data.sqlite", "data.sqlite-journal"].some((file) => existsSync(join(mine.dir, file)) && readFileSync(join(mine.dir, file)).includes(secret));
    const reset = async () => expect(await mine.run(["reset"])).toEqual({ code: 0, stdout: "Done. Nothing is kept on this computer any more.\n", stderr: "" });
    for (const running of [true, false]) {
      const a = await assistant();
      expect(await a.call("add")).toEqual([1]);
      await a.call("keep", secret);
      expect(kept()).toBe(true);
      const { pid } = await a.call("about");
      const gone = new Promise((done) => (a.client.onclose = () => done(true)));
      if (!running) process.kill(pid, "SIGKILL");
      if (!running) await gone;
      await reset();
      expect(await gone).toBe(true);
      expect(kept()).toBe(false);
    }
  });

  it("can be reset when its file is broken", async () => {
    await (await assistant()).client.close();
    await mine.run(["reset"]);
    writeFileSync(join(mine.dir, "data.sqlite"), "not a database, but something private");
    expect(await mine.run([])).toEqual({ code: 1, stdout: "", stderr: "xplora-mcp-app couldn't start. file is not a database\n" });
    expect(await mine.run(["reset"])).toMatchObject({ code: 0 });
    expect(existsSync(join(mine.dir, "data.sqlite"))).toBe(false);
  });

  it("keeps nothing that was replaced or deleted", async () => {
    const a = await assistant();
    // Long enough that SQLite wouldn't write over it soon
    await a.call("keep", "an old secret ".repeat(2000));
    await a.call("keep", "a new one");
    const bytes = () => Buffer.concat(["data.sqlite", "data.sqlite-journal"].map((file) => readFileSync(join(mine.dir, file)))).toString("latin1");
    expect([bytes().includes("a new one"), bytes().includes("an old secret")]).toEqual([true, false]);
  });

  it("outlives one request's mistake", async () => {
    const a = await assistant();
    await a.call("careless");
    await pause(50);
    expect(await a.call("add")).toEqual([1]);
  });

  it("says why it couldn't start", async () => {
    const { code, stdout, stderr } = await mine.run([], { XPLORA_MCP_APP_DIR: "/dev/null/no" });
    expect([code, stdout]).toEqual([1, ""]);
    expect(stderr).toMatch(/^xplora-mcp-app couldn't start\. .*(ENOTDIR|not a directory).*\n$/);
  });
});

describe("what it stands in for", { timeout: 20_000 }, () => {
  it("keeps values as they are", async () => {
    const a = await assistant();
    const value = { text: "ä", list: [1, null, { yes: true }] };
    expect(await a.call("keep", value)).toEqual(value);
  });

  it("rings an alarm that passed while it was off, and again one that failed", async () => {
    const a = await assistant();
    await a.call("ringIn", 400);
    process.kill((await a.call("about")).pid, "SIGKILL");
    await pause(600);
    const b = await assistant();
    await until(async () => (await b.call("rung")).times === 1);
    await b.call("failNext", 1);
    await b.call("ringIn", 0);
    await until(async () => (await b.call("rung")).times === 3);
    expect(await b.call("rung")).toEqual({ times: 3, next: null });
  });
});

describe("its pages", { timeout: 20_000 }, () => {
  /** Exactly these bytes on the wire: fetch would tidy up the path and the headers */
  const raw = (origin: string, method: string, path: string, headers: Record<string, string>, body = "") =>
    new Promise<{ status: number; text: string }>((done, fail) => {
      const req = request({ host: "127.0.0.1", port: new URL(origin).port, method, path, headers: { Host: new URL(origin).host, ...headers } }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode!, text }));
      });
      req.once("error", fail).end(body);
    });
  const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

  it("have the owner choose the PIN once", async () => {
    const a = await assistant();
    const origin: string = await a.call("origin");
    const setup = `${origin}/setup`;
    const choose = (pin: string, again = pin) => fetch(setup, { method: "POST", headers: { Origin: origin }, body: new URLSearchParams({ "new-pin": pin, again }), redirect: "manual" });
    expect(await (await fetch(setup)).text()).toContain("Choose a PIN");
    expect((await choose("12345")).status).toBe(400);
    expect((await choose("123456", "123457")).status).toBe(400);
    const chosen = await choose("123456");
    expect([chosen.status, chosen.headers.get("Location")]).toEqual([303, setup]);
    const seen = async () => (await fetch(setup, { headers: { "CF-Connecting-IP": "203.0.113.7", Cookie: "a=1" } })).json();
    expect(await seen()).toEqual({ pin: "123456", from: "127.0.0.1", cookies: "a=1" });
    await choose("999999");
    expect(await seen()).toMatchObject({ pin: "123456" });
  });

  it("keep the first PIN when two are chosen at once, and tell the other that it isn't saved", async () => {
    const a = await assistant();
    const origin: string = await a.call("origin");
    const choose = async (pin: string) => {
      const res = await fetch(`${origin}/setup`, { method: "POST", headers: { Origin: origin, "X-Together": "1" }, body: new URLSearchParams({ "new-pin": pin, again: pin }), redirect: "manual" });
      return { pin, status: res.status, html: await res.text() };
    };
    const [kept, other] = (await Promise.all([choose("111111"), choose("222222")])).sort((x, y) => x.status - y.status);
    expect([kept!.status, other!.status]).toEqual([303, 409]);
    expect(other!.html).toContain("wasn't saved");
    expect((await a.call("about")).pin).toBe(kept!.pin);
  });

  it("answer a form that's too large, instead of hanging up", async () => {
    const origin: string = await (await assistant()).call("origin");
    const res = await fetch(`${origin}/setup`, { method: "POST", headers: { Origin: origin }, body: new URLSearchParams({ "new-pin": "1".repeat(3_000_000) }) });
    expect([res.status, await res.text()]).toEqual([413, "That's too large."]);
  });

  it("can't be used by a website", async () => {
    const a = await assistant();
    const origin: string = await a.call("origin");
    const body = "new-pin=123456&again=123456";
    const post = async (path: string, headers: Record<string, string>) => (await raw(origin, "POST", path, { ...FORM, ...headers }, body)).status;
    expect(await post("/setup", { Origin: "http://evil.example" })).toBe(400);
    // A path that names another host stays a path: otherwise that host's own forms would pass as ours
    for (const path of ["//evil.example/setup", "http://evil.example/setup", "/\\evil.example/setup"]) expect(await post(path, { Origin: "http://evil.example" })).toBe(404);
    // A website that pointed its own name at this computer
    const host = `evil.example:${new URL(origin).port}`;
    expect(await post("/setup", { Host: host, Origin: `http://${host}` })).toBe(403);
    expect(await a.call("about")).toMatchObject({ pin: null });
  });
});
