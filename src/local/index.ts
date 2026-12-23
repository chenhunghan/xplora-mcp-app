/**
 * The command an assistant starts (`npx -y <name>`): connects it to the local
 * server (./daemon.ts) over stdio, starting that first if it isn't running.
 * Writes nothing of its own to stdout, which belongs to MCP.
 *
 *   <name>        for assistants
 *   <name> setup  opens the setup page
 *   <name> reset  forgets everything kept on this computer
 */
import { spawn } from "node:child_process";
import { connect, type Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { databaseFile, dir, dirVariable, ID_LENGTH, name, serverId, socketPath, version } from "./about.js";
import { clearFile } from "./storage.js";

const START_MS = 15_000;
const ANSWER_MS = Number(process.env["LOCAL_ANSWER_MS"] ?? 15_000);
const NO_ANSWER = `${name} is running but doesn't answer. Restart this computer and try again.`;

/** Tells the server what the connection is for. Null when there's none, it's ending, or another program answers in its place. */
function dial(what: "mcp" | "setup" | "reset"): Promise<Socket | null> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let id = "";
    const stuck = setTimeout(() => {
      reject(new Error(NO_ANSWER));
      socket.destroy();
    }, ANSWER_MS);
    // Leaves what follows the id for whoever reads next
    const answered = () => {
      const answer = socket.read(ID_LENGTH) as Buffer | null;
      if (answer === null) return;
      if (answer.toString() !== id) return void socket.destroy();
      clearTimeout(stuck);
      socket.off("readable", answered);
      resolve(socket);
    };
    socket.on("readable", answered);
    socket.on("connect", () => {
      id = serverId();
      socket.write(`${what} ${version}\n`);
    });
    socket.on("error", () => undefined);
    socket.once("close", () => {
      clearTimeout(stuck);
      resolve(null);
    });
  });
}

/** A connection to the server, started if needed. */
async function reach(what: "mcp" | "setup"): Promise<Socket> {
  let error = "";
  let ended: number | undefined;
  const start = () => {
    ended = undefined;
    // On its own, so it outlives this assistant. Its first error comes back here.
    const server = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "daemon.js")], { detached: true, cwd: homedir(), env: { ...process.env, [dirVariable]: dir }, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    server.stderr.on("data", (d: Buffer) => (error += d));
    server.once("error", (err) => {
      error = err.message;
      ended = 1;
    });
    // "close", not "exit": by then its error has arrived
    server.once("close", (code) => (ended = code ?? 1));
    return server;
  };
  let server: ReturnType<typeof start> | undefined;
  for (const end = Date.now() + START_MS; Date.now() < end && !ended; await delay(50)) {
    const socket = await dial(what);
    if (socket) {
      server?.stderr.destroy();
      server?.unref();
      return socket;
    }
    // Ended without an error: another process had the file, and is starting too or was just ending
    if (!server || ended === 0) server = start();
  }
  throw new Error(`${name} couldn't start. ${error.trim()}`.trim());
}

/** The running server erases its own data: from outside, it could go on with what it has open. */
async function reset(): Promise<void> {
  for (const end = Date.now() + START_MS; Date.now() < end; await delay(50)) {
    const running = await dial("reset");
    running?.destroy();
    if (running || clearFile(databaseFile)) return;
  }
  throw new Error(NO_ANSWER);
}

function openInBrowser(url: string): void {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(command!, args, { stdio: "ignore", detached: true })
    .once("error", () => undefined)
    .unref();
}

async function main(command: string | undefined): Promise<void> {
  if (command === "setup") {
    let url = "";
    for await (const chunk of await reach("setup")) url += String(chunk);
    console.log(`Opening ${url}\nIf nothing opens, open that address yourself, on this computer.`);
    openInBrowser(url);
  } else if (command === "reset") {
    await reset();
    console.log("Done. Nothing is kept on this computer any more.");
  } else if (command !== undefined) {
    throw new Error(`Unknown command "${command}". Use setup, reset, or none (for an assistant).`);
  } else {
    const socket = await reach("mcp");
    let done = false;
    process.stdin.once("end", () => (done = true));
    socket.once("close", () => {
      process.exitCode = done ? 0 : 1;
      process.stdin.destroy();
    });
    process.stdin.pipe(socket).pipe(process.stdout);
  }
}

main(process.argv[2]).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
