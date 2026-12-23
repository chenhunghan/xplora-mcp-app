/** What the command and the server it starts both need to know: who they are, and where they meet. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { name, version } from "../../package.json";

export { name, version };

/** Moves the folder below, for tests */
export const dirVariable = `${name.toUpperCase().replaceAll("-", "_")}_DIR`;
/** Everything that's kept on this computer */
export const dir = resolve(process.env[dirVariable] ?? join(homedir(), `.${name}`));
export const databaseFile = join(dir, "data.sqlite");
/**
 * What the running server answers to a command, new each time one starts. Only
 * this user can read it. On Windows another account's program could answer in
 * the server's place while it's off, since a pipe isn't in the folder.
 */
export const idFile = join(dir, "server.id");
export const ID_LENGTH = 64;
export function serverId(): string {
  try {
    return readFileSync(idFile, "utf8");
  } catch {
    return "";
  }
}
export const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\${name}-${createHash("sha256").update(dir).digest("hex").slice(0, 16)}` : join(dir, "server.sock");
