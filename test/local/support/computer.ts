/** A computer of its own for the built command: its data in a new folder, and the outside world played by the test. */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { Reply } from "../../emulator/outside.js";

type Outside = (method: string, url: string, headers: Headers, body: string) => Reply | "drop";
const NOTHING: Outside = () => ({ status: 599, type: "text/plain", body: "Blocked by the test" });

export async function computer(command: string, outside: Outside = NOTHING) {
  const root = mkdtempSync(join(tmpdir(), "local-"));
  const [dir, opened, pid] = [join(root, "data"), join(root, "opened"), join(root, "pid")];
  // Instead of a browser
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(root, name), `#!/bin/sh\nprintf %s "$1" > "${opened}"\n`);
    chmodSync(join(root, name), 0o755);
  }
  const world = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers(req.headers as Record<string, string>);
    const r = outside(headers.get("x-method")!, headers.get("x-url")!, headers, Buffer.concat(chunks).toString());
    if (r === "drop") return void req.socket.destroy();
    res.writeHead(r.status, { "content-type": r.type }).end(r.body);
  });
  await new Promise<void>((done) => world.listen(0, "127.0.0.1", done));

  const env = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...(process.env as Record<string, string>),
    PATH: `${root}${delimiter}${process.env["PATH"]}`,
    XPLORA_MCP_APP_DIR: dir,
    // A test that breaks doesn't leave a server behind for long
    LOCAL_LINGER_MS: "20000",
    TEST_PID: pid,
    TEST_OUTSIDE: `http://127.0.0.1:${(world.address() as AddressInfo).port}`,
    NODE_OPTIONS: `--import=${resolve("test/local/support/outside.mjs")}`,
    ...extra,
  });
  const connected: Client[] = [];
  /** Whether the server answers at its socket. */
  const running = () =>
    new Promise<boolean>((done) => {
      const socket = connect(join(dir, "server.sock"));
      socket.once("connect", () => (socket.destroy(), done(true)));
      socket.once("error", () => done(false));
    });

  /** Runs the command as a person would, in a terminal. */
  const run = async (args: string[], extra?: Record<string, string>) => {
    const child = spawn(process.execPath, [command, ...args], { env: env(extra), stdio: ["ignore", "pipe", "pipe"] });
    const said = { stdout: "", stderr: "" };
    child.stdout.on("data", (d) => (said.stdout += d));
    child.stderr.on("data", (d) => (said.stderr += d));
    return { code: await new Promise<number | null>((done) => child.once("close", done)), ...said };
  };

  return {
    dir,
    env,
    run,
    /** The address the browser got; it starts on its own, after the command. */
    opened: async () => {
      await until(() => existsSync(opened) && statSync(opened).size > 0);
      return readFileSync(opened, "utf8");
    },
    /** An assistant that starts the command, and everything that came out of it besides MCP. */
    assistant: async (extra?: Record<string, string>, other = command) => {
      const transport = new StdioClientTransport({ command: process.execPath, args: [other], env: env(extra), stderr: "pipe" });
      const noise: string[] = [];
      transport.stderr!.on("data", (d) => noise.push(String(d)));
      const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: "auto" } });
      client.onerror = (err) => noise.push(String(err));
      await client.connect(transport);
      connected.push(client);
      return { client, noise };
    },
    running,
    /** As when the computer is switched off. */
    crash: async () => {
      process.kill(Number(readFileSync(pid, "utf8")), "SIGKILL");
      await until(async () => !(await running()));
    },
    /** Ends the server too, with everything it kept. */
    remove: async () => {
      await Promise.all(connected.map((c) => c.close()));
      await run(["reset"]);
      world.close();
      world.closeAllConnections();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export async function until(what: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await what()) return;
  throw new Error("It never happened");
}
