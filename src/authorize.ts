/**
 * Connecting an app (OAuth authorize): who gets access, the owner's PIN, and
 * the Xplora login if none is saved. The OAuth request travels sealed in the
 * form (15 minutes), so nothing is stored until the PIN is right. For the step
 * after it, a cookie says that it was (./pin.ts), for this one request only.
 */
import { authorizationErrorRedirect, type AuthRequest } from "@cloudflare/workers-oauth-provider";
import { assistantAt } from "./assistants.js";
import { Sealer } from "./crypto.js";
import { encryptionKey, vaultOf, type WorkerEnv } from "./env.js";
import { ask, escapeHtml, page, TICK } from "./html.js";
import { comesBack, hiddenField, logIn, loginPage } from "./login.js";
import { askPin, checkPin, clientKey, endPass, givePass, hasPass, noPinPage, pinConfigured, pinHelp, sameOrigin } from "./pin.js";

const PATH = "/authorize";
const TTL_MS = 15 * 60_000;

interface App {
  /** "known" by its return address; "computer": an app on the person's own computer, named as it calls itself; else the return address's host */
  kind: "known" | "computer" | "unknown";
  name: string;
}

interface Pending {
  id: string;
  authRequest: AuthRequest;
  app: App;
  until: number;
}

function sealer(env: WorkerEnv) {
  return new Sealer(() => encryptionKey(env));
}

function stopped(title: string, text: string, status = 400): Response {
  return page({ title, body: `<p>${escapeHtml(text)}</p>`, status });
}

const inApp = ({ kind, name }: App) => (kind === "known" ? name : "your assistant");

function pinStep({ app, authRequest }: Pending, sealed: string, env: WorkerEnv, error?: string): Response {
  const it = app.kind === "known" ? app.name : "It";
  // After a wrong PIN, what it says to do now takes the place of the usual advice
  const lines = [
    app.kind === "computer" && `It calls itself ${app.name}.`,
    app.kind === "computer" && !error && "Only if you asked for this just now.",
    app.kind === "known" && !error && `Only if you just asked for this in ${app.name}.`,
  ].filter(Boolean);
  // The assistant hears it at once, or it would go on waiting. Never sends anyone to an address we don't know.
  const no = app.kind === "unknown" ? `${PATH}?no` : authorizationErrorRedirect(authRequest, "access_denied");
  return page({
    title: `Let ${app.kind === "computer" ? "an app on this computer" : app.name} see your kids' watches?`,
    referrerPolicy: "same-origin",
    ...(error && { status: 400, error }),
    body: `${lines.length ? `<p>${escapeHtml(lines.join(" "))}</p>` : ""}
${app.kind === "unknown" ? `<p class="warn">We don't know this app. Go on only if you're setting it up yourself.</p>` : ""}
<p>It can also send messages and change alarms.</p>
<form method="post" action="${PATH}">${hiddenField("tx", sealed)}${askPin(env, error !== undefined)}
<div class="end"><button class="go">Allow</button><a class="quiet" href="${escapeHtml(no)}">No</a>${
      error
        ? pinHelp(env)
        : ask(
            "What can it do?",
            `See where your kids are, their messages with you, and their calls and alerts. Send messages to the watches, and change school mode, alarms and safe zones. ${escapeHtml(it)} decides whether to ask you first. What it sees also goes to the company that runs it.`,
          )
    }</div></form>`,
  });
}

export async function handleAuthorize(request: Request, env: WorkerEnv): Promise<Response> {
  if (!pinConfigured(env)) return noPinPage();
  if (request.method === "POST") return next(request, env);
  if (new URL(request.url).search === "?no") return page({ title: "OK, nothing was connected.", body: "<p>You can close this page.</p>" });
  // Before parsing: a client metadata document URL makes the provider fetch it
  const limited = await vaultOf(env).rateLimit(`authorize:${await clientKey(request)}`, 20, TTL_MS);
  if (!limited.ok) return stopped("That was too many times", "Wait a quarter of an hour, then connect again in your assistant.", 429);
  let authRequest: AuthRequest;
  try {
    authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch {
    // Never redirect from here: an unknown return address would make this an open redirect
    return stopped("That didn't work", "Go back to your assistant and connect again.");
  }
  const consent = await env.OAUTH_PROVIDER.describeConsent(authRequest);
  const known = assistantAt(consent.redirectUri);
  // An app's own name is whatever it said, so it never stands for who gets access
  const app: App = known ? { kind: "known", name: known } : consent.redirectIsLoopback ? { kind: "computer", name: consent.clientName.slice(0, 40) } : { kind: "unknown", name: consent.redirectHost };
  const pending: Pending = { id: crypto.randomUUID(), authRequest, app, until: Date.now() + TTL_MS };
  return pinStep(pending, await sealer(env).seal("connect", pending), env);
}

/** The PIN, then the Xplora login if there's none that works, then connected. */
async function next(request: Request, env: WorkerEnv): Promise<Response> {
  if (!sameOrigin(request)) return stopped("That didn't work", "Go back to your assistant and connect again.", 403);
  const data = await request.formData().catch(() => null);
  const sealed = String(data?.get("tx") ?? "");
  const pending = await sealer(env)
    .open<Pending>("connect", sealed)
    .catch(() => null);
  if (!data || !pending) return stopped("That didn't work", "Go back to your assistant and connect again.");
  if (pending.until < Date.now()) return stopped("This page was open too long", `Go back to ${inApp(pending.app)} and connect again.`);

  const hidden = hiddenField("tx", sealed);
  if (data.has("account")) {
    if (!(await hasPass(request, env, PATH, pending.id))) return pinStep(pending, sealed, env, "Enter your PIN again.");
    const saved = await logIn(request, env, data);
    if (!saved.ok) return loginPage(env, { sent: data, refused: saved, hidden });
    return connect(request, env, pending, await comesBack(env, true));
  }
  const pin = await checkPin(env, request, String(data.get("pin") ?? ""));
  if (!pin.ok) return pinStep(pending, sealed, env, pin.message);
  const login = await vaultOf(env).loginInfo();
  if (!login || login.refused) return loginPage(env, { hidden, expired: login?.refused ?? false, headers: { "Set-Cookie": await givePass(request, env, PATH, pending.id) } });
  return connect(request, env, pending);
}

async function connect(request: Request, env: WorkerEnv, { authRequest, app }: Pending, warning = ""): Promise<Response> {
  const metadata = { client: app.kind === "computer" ? `${app.name} (on a computer)` : app.name };
  const done = await env.OAUTH_PROVIDER.completeAuthorization({ request: authRequest, userId: "owner", metadata, scope: authRequest.scope, props: {} }).catch(() => null);
  // Its registration ended meanwhile, or its own site didn't answer
  if (!done) return stopped("That didn't work", `Go back to ${inApp(app)} and connect again.`);
  return page({
    title: "Done.",
    above: TICK,
    body: `${warning}<p>You can ask:</p><p class="say">Where are the kids?</p>
<div class="end"><a class="go" href="${escapeHtml(done.redirectTo)}">Go back to ${escapeHtml(inApp(app))}</a></div>`,
    // Not before the warning is read
    ...(!warning && { refresh: done.redirectTo }),
    headers: { "Set-Cookie": endPass(request, PATH) },
  });
}
