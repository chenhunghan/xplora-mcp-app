/** The bundle wrangler would deploy, in Cloudflare's local runtime. Xplora is the emulator; any other outside request is refused. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertV4MiniflareOptions, Miniflare, Response, type Request } from "miniflare";
import { unstable_getMiniflareWorkerOptions } from "wrangler";
import { XploraEmulator } from "../emulator/xplora.js";

export const PIN = "246810";

function build(): { path: string; contents: string }[] {
  const dir = mkdtempSync(join(tmpdir(), "xplora-e2e-"));
  try {
    const run = spawnSync(process.execPath, [join("node_modules", "wrangler", "bin", "wrangler.js"), "deploy", "--dry-run", "--outdir", dir], { encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    if (run.status !== 0) throw new Error(`wrangler couldn't build the Worker:\n${run.stdout}${run.stderr}`);
    return readdirSync(dir)
      .filter((f) => f !== "README.md" && !f.endsWith(".map"))
      .map((path) => ({ path, contents: readFileSync(join(dir, path), "utf8") }))
      .sort((a, b) => Number(b.path === "index.js") - Number(a.path === "index.js"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

export async function startWorker() {
  const xplora = new XploraEmulator();
  const strays: string[] = [];
  const outside = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    // The map: only a square's number and the program's name may leave
    if (url.origin === "https://tile.openstreetmap.org" && /^\/\d+\/\d+\/\d+\.png$/.test(url.pathname) && !req.headers.has("cookie") && !req.headers.has("referer")) {
      return new Response(Buffer.from("89504e470d0a1a0a", "hex"), { headers: { "content-type": "image/png" } });
    }
    if (url.href !== "https://api.prod.myxplora.com/api/") {
      strays.push(`${req.method} ${url.host}${url.pathname}`);
      return new Response("Blocked by the test", { status: 599 });
    }
    const r = xplora.handle(new Headers([...req.headers] as [string, string][]), await req.text());
    return r === "drop" ? Response.error() : new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
  };
  const { workerOptions } = unstable_getMiniflareWorkerOptions("wrangler.jsonc");
  const options = convertV4MiniflareOptions({
    ...workerOptions,
    modules: build().map((m) => ({ type: m.path.endsWith(".js") ? ("ESModule" as const) : ("Text" as const), ...m })),
    // Over a developer's own .dev.vars, which wrangler reads too
    bindings: { ...(workerOptions.bindings as Record<string, string>), OWNER_PIN: PIN, TOKEN_ENCRYPTION_KEY: "" },
    outboundService: outside,
    host: "127.0.0.1",
    port: await freePort(),
  });
  const mf = new Miniflare(options);
  const { origin } = await mf.ready;
  return {
    origin,
    xplora,
    strays,
    /** Everything starts over with only what it stored, as after a deploy. */
    restart: async () => {
      await mf.setOptions(options);
      await mf.ready;
    },
    stop: () => mf.dispose(),
  };
}
