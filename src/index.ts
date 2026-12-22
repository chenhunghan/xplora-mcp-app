/**
 * xplora-mcp-app: the owner's kids' Xplora watches as an MCP server, on the
 * owner's own Cloudflare Worker, with `/mcp` behind OAuth. Never logs
 * requests, tool arguments or results.
 */
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "@modelcontextprotocol/server";
import museGuide from "../docs/muse.md";
import pkg from "../package.json" with { type: "json" };
import { handleAuthorize } from "./authorize.js";
import { Sealer } from "./crypto.js";
import { encryptionKey, vaultOf, type Env } from "./env.js";
import { landing } from "./landing.js";
import { handleMedia } from "./media.js";
import { clientKey } from "./pin.js";
import { createServer, type Account } from "./server.js";
import { handleSetup } from "./setup.js";
import { handleTile } from "./tiles.js";

export { XploraVault } from "./vault-do.js";

/** Grants live while they're used: each refresh extends them by this much. */
const GRANT_IDLE_TTL = 30 * 86_400;

/** Each registration is a KV write; a person connects a few apps. */
const REGISTRATIONS = {
  perIp: { limit: 5, windowMs: 3_600_000 },
  all: { limit: 10, windowMs: 3_600_000 },
};

/** `npm run dev`: the only place without HTTPS */
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

async function limitRegistration(request: Request, env: Env): Promise<Response | null> {
  const vault = vaultOf(env);
  const key = await clientKey(request);
  // Per-address bucket first, so a refused address doesn't use up everyone's total
  for (const [bucket, { limit, windowMs }] of [
    [`register:${key}`, REGISTRATIONS.perIp],
    ["register", REGISTRATIONS.all],
  ] as const) {
    const r = await vault.rateLimit(bucket, limit, windowMs);
    if (!r.ok) {
      return Response.json(
        { error: "too_many_requests", error_description: "Too many client registrations" },
        { status: 429, headers: { "Retry-After": String(Math.ceil(r.retryAfterMs / 1000)) } },
      );
    }
  }
  return null;
}

/** The Durable Object's methods; its RPC types can't express answers of unknown shape */
const accountOf = (env: Env) => vaultOf(env) as unknown as Account;

const mcp: ExportedHandler<Env> & { fetch: NonNullable<ExportedHandler<Env>["fetch"]> } = {
  fetch(request, env) {
    const { origin } = new URL(request.url);
    const sealer = new Sealer(() => encryptionKey(env));
    return createMcpHandler(() => createServer({ origin, version: pkg.version, account: accountOf(env), sealer }), { logger: QUIET }).fetch(request);
  },
};

const site: ExportedHandler<Env> = {
  async fetch(request, env) {
    const { pathname, host } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    if (pathname === "/setup") return handleSetup(request, env);
    if (request.method !== "GET") return new Response("Not found", { status: 404 });
    if (pathname === "/") return landing(request, env, pkg.version);
    if (pathname.startsWith("/media/")) return handleMedia(request, new Sealer(() => encryptionKey(env)), (name, variables) => accountOf(env).request(name, variables));
    if (pathname.startsWith("/tiles/")) return handleTile(request, new Sealer(() => encryptionKey(env)), pkg.version);
    if (pathname === "/muse.md") {
      return new Response(museGuide.replaceAll("<host>", host), { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  },
};

/**
 * Tokens are bound to the URL clients connect to, which is the deployer's
 * own (*.workers.dev or a custom domain): one provider per origin.
 */
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: mcp,
      defaultHandler: site,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      // A kept copy is a KV write per document URL, which anyone can vary
      clientIdMetadataDocumentFallback: false,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      refreshTokenTTL: GRANT_IDLE_TTL,
      refreshTokenIdleTTL: GRANT_IDLE_TTL,
    });
    if (providers.size > 8) providers.clear();
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // workers.dev answers plain HTTP too, which would carry the PIN and the kids' locations readable
    if (url.protocol === "http:" && !LOCAL.has(url.hostname)) {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    if (url.pathname === "/register" && request.method === "POST") {
      const limited = await limitRegistration(request, env);
      if (limited) return limited;
    }
    return providerFor(url.origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
