/**
 * `/setup`: the owner's page, behind the PIN: the Xplora login, whether
 * assistants may send and change things, and the connected apps. After the
 * PIN a sealed cookie (HttpOnly, SameSite=Strict, 15 minutes) stands in for it.
 */
import { createHash } from "node:crypto";
import updateWorkflow from "../docs/update-xplora-mcp-app.yml";
import { prefilledUrl, TEMPLATE_PATH, WORKFLOW_PATH } from "../scripts/update-link.mjs";
import { Sealer } from "./crypto.js";
import { encryptionKey, vaultOf, type Env } from "./env.js";
import { escapeHtml, page } from "./html.js";
import { checkPin, pinConfigured, PIN_MIN_LENGTH, sameOrigin } from "./pin.js";
import { localTime, validTimeZone } from "./time.js";
import type { LoginInfo } from "./account.js";
import type { Login } from "./xplora/api.js";

const COOKIE = "xplora_setup";
const SESSION_MS = 15 * 60_000;

function sealer(env: Env) {
  return new Sealer(() => encryptionKey(env));
}

async function hasSession(request: Request, env: Env): Promise<boolean> {
  const value = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(request.headers.get("Cookie") ?? "")?.[1];
  if (!value) return false;
  try {
    return (await sealer(env).open<{ until: number }>("setup-session", value)).until > Date.now();
  } catch {
    return false;
  }
}

/** Not Secure under `npm run dev`, which has no HTTPS: Safari would drop it. Everywhere else the server is HTTPS only. */
const cookie = (request: Request, value: string, maxAge: number) =>
  `${COOKIE}=${value}; HttpOnly;${request.url.startsWith("https:") ? " Secure;" : ""} SameSite=Strict; Path=/setup; Max-Age=${maxAge}`;

function pinPage(error?: string): Response {
  return page({
    title: "Setup",
    referrerPolicy: "same-origin",
    status: error ? 400 : 200,
    body: `<h1>Setup</h1><p>Enter this server's PIN to continue.</p>
${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
<form method="post" action="/setup"><input type="hidden" name="action" value="pin">
<label for="pin">Your PIN</label><input id="pin" name="pin" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Continue</button></form>`,
  });
}

function loginSection(info: LoginInfo | null, timeZone: string): string {
  const current = !info
    ? `<p>No Xplora account yet.</p>`
    : `<div class="box"><code>${escapeHtml(info.account)}</code> · times shown in ${escapeHtml(info.timeZone)}<br>
<span class="muted">Saved ${escapeHtml(localTime(info.savedAt, info.timeZone).slice(0, 16).replace("T", " "))}</span></div>
${info.refused ? `<p class="error">Xplora refused this login since. Enter it again below.</p>` : ""}
<form method="post" action="/setup"><input type="hidden" name="action" value="forget"><button type="submit" class="secondary">Remove from this server</button></form>`;
  return `<h2>Xplora account</h2>${current}
<details${info && !info.refused ? "" : " open"}><summary>${info ? "Enter it again" : "Add your account"}</summary>
<p class="muted">The same login as in the Xplora app. It's kept encrypted and sent only to Xplora. The password itself isn't kept, but what is kept can sign in to Xplora just as well.</p>
<form method="post" action="/setup"><input type="hidden" name="action" value="login">
<label for="account">Email, or phone as +358 401234567</label><input id="account" name="account" autocomplete="username" autocapitalize="none" spellcheck="false" required>
<label for="password">Xplora password</label><input id="password" name="password" type="password" autocomplete="off" required>
<label for="timeZone">Time zone</label><input id="timeZone" name="timeZone" value="${escapeHtml(timeZone)}" required>
<button type="submit">Sign in and save</button></form></details>`;
}

/** One button that acts at once: a tick box could be ticked and then lost by leaving with another section's button. */
function writesSection(writes: boolean): string {
  return `<h2>Sending and changing: ${writes ? "on" : "off"}</h2>
<p>${writes ? "Connected apps can send messages to the watches and change school mode (silent times)." : "Connected apps can only look. They can't send messages to the watches or change school mode (silent times)."}</p>
<p class="muted">The server tells apps to ask you before each one, but it's the app that asks: have this on only if yours does. "Locate now" works either way.</p>
<form method="post" action="/setup"><input type="hidden" name="action" value="settings"><input type="hidden" name="writes" value="${writes ? "off" : "on"}">
<button type="submit" class="secondary">${writes ? "Turn off" : "Turn on"}</button></form>`;
}

async function appsSection(env: Env, timeZone: string): Promise<string> {
  const { items } = await env.OAUTH_PROVIDER.listUserGrants("owner", { limit: 50 });
  if (!items.length) return `<h2>Connected apps</h2><p>None yet.</p>`;
  return `<h2>Connected apps</h2>${items
    .map(
      (g) => `<div class="item"><span class="grow">${escapeHtml(String((g.metadata as { client?: string } | undefined)?.client ?? "Unknown app"))}<br><span class="muted">since ${escapeHtml(localTime(g.createdAt * 1000, timeZone).slice(0, 10))}</span></span>
<form method="post" action="/setup"><input type="hidden" name="action" value="disconnect"><input type="hidden" name="grant" value="${escapeHtml(g.id)}"><button type="submit" class="secondary small">Disconnect</button></form></div>`,
    )
    .join("")}`;
}

/** Cloudflare's Deploy button leaves the update job out of the copy it makes; only the owner can add it. */
function updatesSection(env: Env): string {
  if (!env.UPDATES_OFF) return "";
  const [, repo, branch] = /^([^#]*)#?(.*)$/.exec(env.UPDATES_OFF)!;
  const link = prefilledUrl(repo, branch, updateWorkflow);
  return `<h2>Automatic updates are off</h2>
<p>${
    link
      ? `<a href="${escapeHtml(link)}" target="_blank" rel="noreferrer">Turn them on in GitHub</a>: the file is filled in, just click <strong>Commit changes</strong>.`
      : `In your copy on GitHub, add <code>${WORKFLOW_PATH}</code> with the contents of <code>${TEMPLATE_PATH}</code>.`
  } It takes one deploy, a few minutes, until this note goes away.</p>`;
}

interface Notice {
  ok: boolean;
  text: string;
}

async function home(request: Request, env: Env, notice?: Notice): Promise<Response> {
  const vault = vaultOf(env);
  const [info, settings] = await Promise.all([vault.loginInfo(), vault.settings()]);
  const here = String((request as { cf?: { timezone?: unknown } }).cf?.timezone ?? "UTC");
  const timeZone = info?.timeZone ?? (validTimeZone(here) ? here : "UTC");
  return page({
    title: "Setup",
    referrerPolicy: "same-origin",
    status: notice && !notice.ok ? 400 : 200,
    body: `<h1>Setup</h1>${notice ? `<p class="${notice.ok ? "ok" : "error"}" role="status">${escapeHtml(notice.text)}</p>` : ""}
${loginSection(info, timeZone)}
${writesSection(settings.writes)}
${await appsSection(env, timeZone)}
${updatesSection(env)}
<form method="post" action="/setup"><input type="hidden" name="action" value="done"><button type="submit" class="secondary">Done</button></form>`,
  });
}

/** The login from the form, or what's wrong with it. */
export function readLogin(data: FormData): Login | string {
  const account = String(data.get("account") ?? "").trim();
  const password = String(data.get("password") ?? "");
  const timeZone = String(data.get("timeZone") ?? "").trim();
  if (!password) return "Enter your Xplora password.";
  if (!validTimeZone(timeZone)) return "That time zone isn't known. It looks like Europe/Helsinki.";
  const passwordMd5 = createHash("md5").update(password).digest("hex");
  if (account.includes("@")) return { email: account, passwordMd5, timeZone };
  const phone = /^\+(\d{1,3})[\s-]+([\d\s-]{4,20})$/.exec(account);
  if (!phone) return "Enter your email, or your phone number with a space after the country code, like +358 401234567.";
  return { countryCode: phone[1]!, phone: phone[2]!.replace(/\D/g, ""), passwordMd5, timeZone };
}

async function saveLogin(env: Env, data: FormData): Promise<Notice> {
  const login = readLogin(data);
  if (typeof login === "string") return { ok: false, text: login };
  const saved = await vaultOf(env).saveLogin(login);
  return saved.ok ? { ok: true, text: "Signed in to Xplora and saved." } : { ok: false, text: saved.message };
}

export async function handleSetup(request: Request, env: Env): Promise<Response> {
  if (!pinConfigured(env)) {
    return page({ title: "Setup", status: 503, body: `<h1>Setup</h1><p class="error">This server has no PIN yet. Set OWNER_PIN (at least ${PIN_MIN_LENGTH} characters) in Cloudflare.</p>` });
  }
  if (request.method === "GET") return (await hasSession(request, env)) ? home(request, env) : pinPage();
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!sameOrigin(request)) return pinPage("This form must be sent from this server's own page.");
  let data: FormData;
  try {
    data = await request.formData();
  } catch {
    return pinPage("This form couldn't be read.");
  }
  const action = data.get("action");
  if (action === "pin") {
    const pin = await checkPin(env, request, String(data.get("pin") ?? ""));
    if (!pin.ok) return pinPage(pin.message);
    const res = await home(request, env);
    res.headers.append("Set-Cookie", cookie(request, await sealer(env).seal("setup-session", { until: Date.now() + SESSION_MS }), SESSION_MS / 1000));
    return res;
  }
  if (!(await hasSession(request, env))) return pinPage("Your setup session ended (15 minutes). Enter your PIN again.");
  switch (action) {
    case "login":
      return home(request, env, await saveLogin(env, data));
    case "forget":
      await vaultOf(env).forgetLogin();
      return home(request, env, { ok: true, text: "Removed. Connected apps can't see anything until you add an account again." });
    case "settings": {
      const writes = data.get("writes") === "on";
      await vaultOf(env).saveSettings({ writes });
      return home(request, env, { ok: true, text: writes ? "Sending and changing is on." : "Sending and changing is off." });
    }
    case "disconnect":
      await env.OAUTH_PROVIDER.revokeGrant(String(data.get("grant") ?? ""), "owner");
      return home(request, env, { ok: true, text: "Disconnected. It can take a minute until the app notices." });
    case "done": {
      const res = page({ title: "Setup", body: `<h1>Done</h1><p>You're signed out of setup.</p><p><a href="/">Back</a></p>` });
      res.headers.append("Set-Cookie", cookie(request, "", 0));
      return res;
    }
    default:
      return home(request, env, { ok: false, text: "Unknown action." });
  }
}
