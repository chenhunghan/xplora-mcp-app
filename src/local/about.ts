/** What the command and the server it starts both need to know: who they are, and where they meet. */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { name, version } from "../../package.json";

export { name, version };

/** Moves the folder below, for tests */
export const dirVariable = `${name.toUpperCase().replaceAll("-", "_")}_DIR`;
/** Everything that's kept on this computer */
export const dir = resolve(process.env[dirVariable] ?? join(homedir(), `.${name}`));
export const databaseFile = join(dir, "data.sqlite");
export const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\${name}-${createHash("sha256").update(dir).digest("hex").slice(0, 16)}` : join(dir, "server.sock");
