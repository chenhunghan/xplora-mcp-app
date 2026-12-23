/** Everything a server may reach: the emulated Xplora, and map images. Anything else is refused and remembered. */
import type { XploraEmulator } from "./xplora.js";

export interface Reply {
  status: number;
  type: string;
  body: string | Buffer;
}

export function outside(xplora: XploraEmulator) {
  const strays: string[] = [];
  const answer = (method: string, address: string, headers: Headers, body: string): Reply | "drop" => {
    const url = new URL(address);
    // The map: only a square's number and the program's name may leave
    if (url.origin === "https://tile.openstreetmap.org" && /^\/\d+\/\d+\/\d+\.png$/.test(url.pathname) && !headers.has("cookie") && !headers.has("referer")) {
      return { status: 200, type: "image/png", body: Buffer.from("89504e470d0a1a0a", "hex") };
    }
    if (url.href !== "https://api.prod.myxplora.com/api/") {
      strays.push(`${method} ${url.host}${url.pathname}`);
      return { status: 599, type: "text/plain", body: "Blocked by the test" };
    }
    const r = xplora.handle(headers, body);
    return r === "drop" ? r : { ...r, type: "application/json" };
  };
  return { strays, answer };
}
