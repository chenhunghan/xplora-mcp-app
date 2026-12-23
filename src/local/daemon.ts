/**
 * The local server: one process for every assistant on this computer, as one
 * Worker is for all of them on Cloudflare. ./index.ts starts it and connects
 * each assistant to it; it ends by itself when nobody needs it.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { PassThrough } from "node:stream";
import type { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { databaseFile, dir, ID_LENGTH, idFile, socketPath, version } from "./about.js";
import { app } from "./app.js";
import { Objects, type ObjectClass } from "./objects.js";
import { InUseError, Store } from "./storage.js";
import { serve } from "./web.js";

/** What a project brings (./app.ts) */
export interface App<Env> {
  /** Its Durable Object classes, by the name in their binding */
  classes: Record<string, ObjectClass<Env>>;
  /** What Cloudflare would pass in */
  env: (namespace: (className: string) => DurableObjectNamespace<never>, pin?: string) => Env;
  /**
   * Its pages. `choosePin` keeps the owner's PIN, which on Cloudflare is set
   * when deploying, unless there is one by now. It says whether this is the one.
   */
  pages: (request: Request, env: Env, choosePin: (pin: string) => boolean) => Promise<Response>;
  setupPath: string;
  /** For one assistant. `origin` is where the pages are. */
  server: (env: Env, origin: string) => McpServer;
  /** Whether to stay for this alarm when nobody uses the server */
  waitsFor: (alarm: number) => boolean;
}

/** A page may still be open after the assistant closed */
const LINGER_MS = Number(process.env["LOCAL_LINGER_MS"] ?? 10 * 60_000);
const CHECK_MS = 30_000;

async function main(): Promise<void> {
  // Nothing is written anywhere, also not by a library: it could hold the owner's data
  for (const method of ["debug", "info", "log", "warn", "error"] as const) console[method] = () => undefined;
  // As on Cloudflare, one request's mistake doesn't end the others
  process.on("unhandledRejection", () => undefined);
  process.umask(0o077);
  mkdirSync(dir, { recursive: true });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const store = new Store(databaseFile);

  const objects = new Objects(store, app.classes);
  const bindings = () => app.env((name) => objects.namespace(name), store.get("local", "pin") as string | undefined);
  const env = bindings();
  objects.env = env;
  let lastUsed = Date.now();
  // Nothing is awaited here: of two forms sent at once, the first one's PIN stays
  const choosePin = (pin: string) => {
    if (store.get("local", "pin") === undefined) {
      store.put("local", "pin", pin);
      Object.assign(env, bindings());
      objects.restart();
    }
    return store.get("local", "pin") === pin;
  };
  /** Page requests at work, such as a login that's being saved */
  let working = 0;
  const web = await serve(async (request) => {
    lastUsed = Date.now();
    working += 1;
    try {
      return await app.pages(request, env, choosePin);
    } finally {
      working -= 1;
    }
  }, Number(store.get("local", "port") ?? 0));
  store.put("local", "port", web.port);
  objects.start();

  const assistants = new Set<Socket>();
  const id = randomBytes(ID_LENGTH / 2).toString("hex");
  writeFileSync(idFile, id);
  let ending = false;
  const stop = (last?: Socket) => {
    ending = true;
    // Before letting go of the file: the next server puts its own socket there
    if (process.platform !== "win32") rmSync(socketPath, { force: true });
    store.close();
    if (last) last.end(id, () => process.exit(0));
    else process.exit(0);
  };
  const door = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    firstLine(socket, (line, rest) => {
      // Without the id, the command starts a new server
      if (ending) return void socket.destroy();
      const [what, theirs] = line.split(" ");
      if (what === "reset") {
        store.clear();
        return stop(socket);
      }
      // After an update, the new version takes over once no assistant uses this one
      if (theirs !== version && !assistants.size && !working) return stop();
      lastUsed = Date.now();
      if (what === "setup") return void socket.end(id + web.origin + app.setupPath);
      socket.write(id);
      assistants.add(socket);
      socket.once("close", () => {
        assistants.delete(socket);
        lastUsed = Date.now();
      });
      serveStdio(() => app.server(env, web.origin), { transport: new StdioServerTransport(rest, socket) });
    });
  });
  // Only the process that has the file gets here, so a socket that's there is left from a crash
  if (process.platform !== "win32") rmSync(socketPath, { force: true });
  await new Promise<void>((resolve, reject) => door.once("error", reject).listen(socketPath, resolve));

  setInterval(() => {
    if (assistants.size || Date.now() - lastUsed < LINGER_MS) return;
    const alarm = objects.nextAlarm();
    if (alarm === undefined || !app.waitsFor(alarm)) stop();
  }, Math.min(CHECK_MS, LINGER_MS));
}

/** What the connection is for, and the rest of what it sends. */
function firstLine(socket: Socket, then: (line: string, rest: PassThrough) => void): void {
  let seen = Buffer.alloc(0);
  const onData = (chunk: Buffer) => {
    seen = Buffer.concat([seen, chunk]);
    const end = seen.indexOf(10);
    if (end < 0) return void (seen.length > 64 && socket.destroy());
    socket.off("data", onData);
    const rest = new PassThrough();
    rest.write(seen.subarray(end + 1));
    socket.pipe(rest);
    then(seen.subarray(0, end).toString(), rest);
  };
  socket.on("data", onData);
}

main().catch((err: unknown) => {
  // Another process already is the server
  if (err instanceof InUseError) process.exit(0);
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
