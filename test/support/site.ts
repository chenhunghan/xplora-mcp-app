/** The server's pages with an account over the emulated Xplora, and a browser that keeps cookies, history aside. */
import type { AuthRequest, ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { handleAuthorize } from "../../src/authorize.js";
import type { Env, WorkerEnv } from "../../src/env.js";
import { landing } from "../../src/landing.js";
import { app } from "../../src/local/app.js";
import { site as pages } from "../../src/site.js";
import { family } from "./family.js";

export const ORIGIN = "https://xplora.example.workers.dev";
export const PIN = "246810";
/** For `site`: on the owner's computer, before the first visit */
export const LOCAL: Partial<Env> = { LOCAL: true, OWNER_PIN: undefined, OAUTH_PROVIDER: undefined };
export const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

interface Grant {
  id: string;
  metadata: { client: string };
  createdAt: number;
  redirectUri: string;
}

/** What the OAuth library does with the pages' answers, in memory. */
function provider() {
  const grants: Grant[] = [];
  return {
    grants,
    parseAuthRequest: async (request: Request) => {
      const { searchParams } = new URL(request.url);
      const redirectUri = searchParams.get("redirect_uri");
      if (!redirectUri) throw new Error("invalid");
      return { clientId: searchParams.get("client_id"), redirectUri, scope: [], state: "s" } as unknown as AuthRequest;
    },
    describeConsent: async ({ clientId, redirectUri }: AuthRequest) => {
      const { hostname } = new URL(redirectUri);
      return { clientId, clientName: clientId, redirectUri, redirectHost: hostname, redirectIsLoopback: hostname === "localhost", scope: [] } satisfies ConsentDescription;
    },
    completeAuthorization: async ({ request, metadata }: { request: AuthRequest; metadata: Grant["metadata"] }) => {
      const id = `grant-${grants.length + 1}`;
      grants.push({ id, metadata, createdAt: Math.floor(Date.now() / 1000), redirectUri: request.redirectUri });
      return { redirectTo: `${request.redirectUri}?code=${id}&state=s` };
    },
    listUserGrants: async (_: string, { cursor = "0", limit = 1000 }: { cursor?: string; limit?: number } = {}) => {
      const end = Number(cursor) + limit;
      return { items: grants.slice(Number(cursor), end), ...(end < grants.length && { cursor: String(end) }) };
    },
    revokeGrant: async (id: string) => void grants.splice(0, grants.length, ...grants.filter((g) => g.id !== id)),
  };
}

export function site(clock: { now: number } = { now: Date.now() }, extra: Partial<Env> = {}) {
  const f = family(clock);
  const { account, vault, temporaries } = f;
  const owner = {
    loginInfo: () => account.loginInfo(),
    saveLogin: (...a: Parameters<typeof account.saveLogin>) => account.saveLogin(...a),
    forgetLogin: () => account.forgetLogin(),
    setTimeZone: (zone: string) => account.setTimeZone(zone),
    request: (...a: Parameters<typeof account.request>) => account.request(...a),
    temporary: (...a: Parameters<typeof temporaries.list>) => temporaries.list(...a),
    rateLimit: (...a: Parameters<typeof vault.rateLimit>) => vault.rateLimit(...a),
    pinAttempt: (...a: Parameters<typeof vault.pinAttempt>) => vault.pinAttempt(...a),
    pinCorrect: (...a: Parameters<typeof vault.pinCorrect>) => vault.pinCorrect(...a),
  };
  const VAULT = { jurisdiction: () => VAULT, idFromName: (n: string) => n, get: () => owner };
  const oauth = provider();
  const env = { OWNER_PIN: PIN, TOKEN_ENCRYPTION_KEY: "a".repeat(64), VAULT, OAUTH_PROVIDER: oauth, ...extra } as unknown as WorkerEnv;
  const origin = env.LOCAL ? "http://127.0.0.1:8443" : ORIGIN;

  const answer = (request: Request) => {
    const { pathname } = new URL(request.url);
    if (env.LOCAL) return app.pages(request, env, (pin) => (env.OWNER_PIN ??= pin) === pin);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    return pathname === "/" ? landing(request, env, "1.2.3") : pages(request, env, "1.2.3");
  };
  /** One person's browser. `timezone` is where Cloudflare sees it. */
  const browser = ({ ip = "203.0.113.7", timezone = "Europe/Helsinki" as string | undefined } = {}) => {
    const cookies = new Map<string, { path: string; value: string }>();
    const send = async (path: string, init: RequestInit = {}, keep = true) => {
      const url = new URL(path, origin);
      const sent = [...cookies].filter(([, c]) => url.pathname === c.path).map(([name, c]) => `${name}=${c.value}`);
      const request = new Request(url, { ...init, headers: { "CF-Connecting-IP": ip, Origin: origin, ...(sent.length && { Cookie: sent.join("; ") }), ...(init.headers as Record<string, string>) } });
      if (!env.LOCAL) Object.assign(request, { cf: { timezone } });
      const res = await answer(request);
      for (const set of keep ? res.headers.getSetCookie() : []) {
        const [, name, value, cookiePath, age] = /^([^=]+)=([^;]*);.*Path=([^;]+); Max-Age=(\d+)/.exec(set)!;
        if (age === "0") cookies.delete(name!);
        else cookies.set(name!, { path: cookiePath!, value: value! });
      }
      return res;
    };
    return {
      cookies,
      open: (path: string) => send(path),
      submit: (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) => send(path, { method: "POST", body: new URLSearchParams(fields), headers }),
    };
  };
  return { ...f, env, oauth, browser };
}

const unescape = (s: string) => s.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");

/** The value of a hidden field, or where the link with this text goes. */
export const hidden = (html: string, name: string): string => unescape(new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? "");
export const linkTo = (html: string, text: string): string => unescape(new RegExp(`<a [^>]*href="([^"]+)"[^>]*>(?:<span>)?${text}`).exec(html)?.[1] ?? "");
