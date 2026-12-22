/**
 * Map images for the view in src/map.html, from OpenStreetMap through this
 * server: the map service sees which squares of the map are asked for, but not
 * by whom. The address carries a sealed permission, so nobody else can use it.
 */
import { UnsealError, type Sealer } from "./crypto.js";

const LINK_MS = 12 * 3_600_000;
const WEEK_S = 7 * 86_400;
export const TILES = "https://tile.openstreetmap.org";

export async function tileLink(sealer: Sealer, origin: string): Promise<string> {
  return `${origin}/tiles/${await sealer.seal("tiles", { until: Date.now() + LINK_MS })}`;
}

export async function handleTile(request: Request, sealer: Sealer, version: string): Promise<Response> {
  const none = (status: number) => new Response("No map image", { status, headers: { "Cache-Control": "no-store" } });
  const [, , permission = "", ...rest] = new URL(request.url).pathname.split("/");
  const [z, x, y] = (/^(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/.exec(rest.join("/")) ?? []).slice(1).map(Number);
  if (z === undefined || x === undefined || y === undefined || z > 19 || x >= 2 ** z || y >= 2 ** z) return none(404);
  try {
    const { until } = await sealer.open<{ until: number }>("tiles", permission);
    if (until < Date.now()) return none(410);
  } catch (err) {
    if (err instanceof UnsealError) return none(404);
    throw err;
  }
  const res = await fetch(`${TILES}/${z}/${x}/${y}.png`, {
    // OpenStreetMap asks every program to say what it is
    headers: { "User-Agent": `xplora-mcp-app/${version}`, Accept: "image/png" },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok || res.headers.get("Content-Type") !== "image/png") return none(502);
  return new Response(res.body, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": `private, max-age=${WEEK_S}`,
      // The view runs on the assistant's own origin
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
