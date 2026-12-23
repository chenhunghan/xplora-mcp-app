/** The server's own pages that are the same on Cloudflare (./index.ts) and on the owner's computer (./local/app.ts). */
import { Sealer } from "./crypto.js";
import { accountOf, encryptionKey, type Env } from "./env.js";
import { handleMedia } from "./media.js";
import { handleSetup } from "./setup.js";
import { handleTile } from "./tiles.js";

export async function site(request: Request, env: Env, version: string): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/setup") return handleSetup(request, env, version);
  if (request.method !== "GET") return new Response("Not found", { status: 404 });
  if (pathname.startsWith("/media/")) return handleMedia(request, new Sealer(() => encryptionKey(env)), (name, variables) => accountOf(env).request(name, variables));
  if (pathname.startsWith("/tiles/")) return handleTile(request, new Sealer(() => encryptionKey(env)), version);
  return new Response("Not found", { status: 404 });
}
