import { afterEach, describe, expect, it, vi } from "vitest";
import { Sealer } from "../src/crypto.js";
import { handleTile, tileLink } from "../src/tiles.js";

const ORIGIN = "https://xplora.example.workers.dev";
const sealer = new Sealer("a".repeat(64));
const get = (url: string) => handleTile(new Request(url), sealer, "1.2.3");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("map images", () => {
  it("come from OpenStreetMap, which learns only the square and the program", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response("png", { headers: { "Content-Type": "image/png", "Set-Cookie": "a=b" } }));
    vi.stubGlobal("fetch", fetched);
    const res = await get(`${await tileLink(sealer, ORIGIN)}/15/18654/9480.png`);
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Set-Cookie"), res.headers.get("Cross-Origin-Resource-Policy")]).toEqual([200, "image/png", null, "cross-origin"]);
    expect(fetched.mock.calls[0]![0]).toBe("https://tile.openstreetmap.org/15/18654/9480.png");
    expect(fetched.mock.calls[0]![1].headers).toEqual({ "User-Agent": "xplora-mcp-app/1.2.3", Accept: "image/png" });
  });

  it("need a permission of this server that's still good, and a square that exists", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 22), toFake: ["Date"] });
    const link = await tileLink(sealer, ORIGIN);
    const media = `${ORIGIN}/tiles/${await sealer.seal("media", { until: Date.now() + 1e9 })}`;
    for (const url of [`${ORIGIN}/tiles/made-up/1/0/0.png`, `${media}/1/0/0.png`, `${link}/1/2/0.png`, `${link}/20/0/0.png`, `${link}/1/0/0.jpg`, `${link}/1/0/0.png/../../../x`, link]) expect((await get(url)).status, url).toBe(404);
    vi.setSystemTime(Date.now() + 13 * 3_600_000);
    expect((await get(`${link}/1/0/0.png`)).status).toBe(410);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("are left out when the map service fails or answers with something else", async () => {
    const link = await tileLink(sealer, ORIGIN);
    for (const answer of [async () => new Response("no", { status: 403 }), async () => new Response("<html>", { headers: { "Content-Type": "text/html" } }), async () => Promise.reject(new TypeError("down"))]) {
      vi.stubGlobal("fetch", answer);
      expect((await get(`${link}/1/0/0.png`)).status).toBe(502);
    }
  });
});
