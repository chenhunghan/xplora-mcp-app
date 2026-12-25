/** What the local server (./daemon.ts) needs to know about this project. */
import { accountOf, encryptionKey, type Env } from "../env.js";
import { Sealer } from "../crypto.js";
import { createServer } from "../server.js";
import { openSettings } from "../setup.js";
import { site } from "../site.js";
import { XploraVault } from "../vault-do.js";
import { version } from "./about.js";
import { choosePinPage } from "./choose-pin.js";
import type { App } from "./daemon.js";

export const app: App<Env> = {
  classes: { XploraVault },
  env: (namespace, pin) => ({ VAULT: namespace("XploraVault"), LOCAL: true, ...(pin && { OWNER_PIN: pin }) }),
  setupPath: "/setup",
  pages: async (request, env, choosePin) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/" && request.method === "GET") return new Response(null, { status: 303, headers: { Location: "/setup" } });
    if (pathname === "/setup" && !env.OWNER_PIN) {
      let kept = false;
      const res = await choosePinPage(request.clone(), (pin) => (kept = choosePin(pin)));
      // Whoever just chose it isn't asked for it again
      if (res && kept) res.headers.append("Set-Cookie", await openSettings(request, env));
      if (res) return res;
    }
    return site(request, env, version);
  },
  server: (env, origin) =>
    createServer({
      origin,
      version,
      account: accountOf(env),
      sealer: new Sealer(() => encryptionKey(env)),
      removalNote: "Xplora would repeat it every week, so this server takes it off the watch afterwards. If this computer is asleep then, it does so on waking up; if it's off, when an assistant next uses this server.",
    }),
  // What's left on a watch comes back every week. It's a week away at most, or six more days when Xplora can't be reached. Without a login it's until there's one.
  waitsFor: () => true,
};
