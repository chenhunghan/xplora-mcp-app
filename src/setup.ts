/**
 * `/setup`: the owner's settings, behind the PIN: a list, and one question at
 * a time (`?show=…`): the Xplora login, the time zone and, on Cloudflare, the
 * connected assistants and automatic updates. After the PIN a cookie stands in
 * for it (./pin.ts).
 */
import updateWorkflow from "../docs/update-xplora-mcp-app.yml";
import { prefilledUrl, TEMPLATE_PATH, WORKFLOW_PATH } from "../scripts/update-link.mjs";
import { assistantAt } from "./assistants.js";
import { vaultOf, type Env } from "./env.js";
import { ask, escapeHtml, field, page, pick, TICK, type PageOptions } from "./html.js";
import { whoMadeThis } from "./landing.js";
import { comesBack, hiddenField, logIn, loginPage } from "./login.js";
import { askPin, checkPin, endPass, givePass, hasPass, noPinPage, pinConfigured, pinHelp, sameOrigin } from "./pin.js";
import { cities, cityOf, localTime, timeZoneOf } from "./time.js";

const PATH = "/setup";
const PASS = "settings";

/** What was just done, above the list it's in. */
type Note = string | undefined;

const question = (o: PageOptions) => page({ referrerPolicy: "same-origin", ...(o.error && { status: 400 }), ...o });
const link = (show: string) => `${PATH}?show=${show}`;
const quiet = (href: string, text: string) => `<a class="quiet" href="${href}">${text}</a>`;
/** `warning` is trusted HTML */
const above = (note: Note, warning = "") => (note ? { above: `<p class="note" role="status">${escapeHtml(note)}</p>${warning}` } : {});
const action = (name: string) => hiddenField("action", name);

function pinPage(env: Env, error?: string): Response {
  // Posts to the address it's at, so the question that was asked for comes next
  return question({
    title: "Enter your PIN",
    ...(error && { error }),
    body: `${error ? "" : "<p>Then you can change your settings.</p>"}
<form method="post">${action("pin")}${askPin(env, error !== undefined)}<div class="end"><button class="go">Next</button>${error ? pinHelp(env) : ""}</div></form>`,
  });
}

interface Assistant {
  name: string;
  /** Epoch ms */
  since: number;
  grants: string[];
}

/** One for each name: connecting again, or a double click, can leave several grants for the same one. Null on the owner's computer, where nothing is connected this way. */
async function assistants(env: Env): Promise<Assistant[] | null> {
  if (!env.OAUTH_PROVIDER) return null;
  const found = new Map<string, Assistant>();
  let cursor: string | undefined;
  do {
    const some = await env.OAUTH_PROVIDER.listUserGrants("owner", { ...(cursor && { cursor }) });
    for (const g of some.items) {
      // By its address first: up to 0.3.1 the name was the app's domain, or what it called itself
      const name = assistantAt(g.redirectUri) ?? String((g.metadata as { client?: string } | undefined)?.client ?? "Unknown app");
      const same = found.get(name) ?? { name, since: Infinity, grants: [] };
      found.set(name, { name, since: Math.min(same.since, g.createdAt * 1000), grants: [...same.grants, g.id] });
    }
    ({ cursor } = some);
  } while (cursor);
  return [...found.values()];
}

async function list(env: Env, version: string, note?: Note, warning?: string): Promise<Response> {
  const [login, connected] = await Promise.all([vaultOf(env).loginInfo(), assistants(env)]);
  // On the owner's computer there's nothing else before the first login
  if (!login && !connected) return loginQuestion(env, above(note, warning));
  return question({
    title: "Settings",
    ...above(note, warning),
    body: `<div class="fields">${pick("Xplora login", !login ? "Not logged in yet" : login.refused ? "Not accepted any more. Log in again." : login.account, link("login"))}${connected ? pick("Assistants", connected.map((a) => a.name).join(", ") || "None yet", link("assistants")) : ""}${
      login ? pick("Time zone", `${cityOf(login.timeZone)}, now ${localTime(Date.now(), login.timeZone).slice(11, 16)}`, link("time")) : ""
    }${env.UPDATES_OFF ? pick("Updates", "Off", link("updates")) : ""}</div>
<div class="end"><form method="post" action="${PATH}">${action("done")}<button class="quiet">Close settings</button></form>${whoMadeThis(version)}</div>`,
  });
}

async function loginQuestion(env: Env, o: Pick<Parameters<typeof loginPage>[1], "sent" | "refused" | "above"> = {}): Promise<Response> {
  const isTheList = env.LOCAL && !(await vaultOf(env).loginInfo());
  return loginPage(env, { ...o, hidden: action("login"), ...(!isTheList && { under: quiet(PATH, "Back") }) });
}

async function loggedIn(env: Env): Promise<Response> {
  const connected = await assistants(env);
  const body = connected && !connected.length ? `<div class="end"><a class="go" href="/">Connect an assistant</a>` : `<p>Now you can ask your assistant:</p><p class="say">Where are the kids?</p><div class="end">`;
  return question({ title: "You're logged in to Xplora", above: TICK, body: `${await comesBack(env, true)}${body}${quiet(PATH, "Settings")}</div>` });
}

async function aboutLogin(env: Env): Promise<Response> {
  const login = await vaultOf(env).loginInfo();
  if (!login) return loginQuestion(env);
  return question({
    title: "Your Xplora login",
    body: `<p>${escapeHtml(login.account)}${login.refused ? "<br>Xplora doesn't accept it any more." : ""}</p>
<div class="fields">${pick("Log in again", "If your password changed", link("again"))}${pick("Remove it", undefined, link("remove"))}</div>
<div class="end">${quiet(PATH, "Back")}</div>`,
  });
}

async function removeLogin(env: Env): Promise<Response> {
  return question({
    title: "Remove your Xplora login?",
    body: `<p>Your assistants can't see the watches until you log in again.</p>${await comesBack(env)}
<form method="post">${action("forget")}<div class="end"><button class="go">Remove</button>${quiet(PATH, "Keep it")}</div></form>`,
  });
}

function connectedList(connected: Assistant[], timeZone: string, note?: Note): Response {
  if (!connected.length) {
    return question({ title: "No assistant is connected", ...above(note), body: `<div class="end"><a class="go" href="/">Connect one</a>${quiet(PATH, "Back")}</div>` });
  }
  const since = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(ms);
  return question({
    title: "Who can see your kids' watches?",
    ...above(note),
    body: `<div class="fields">${connected.map((a) => pick(a.name, `Since ${since(a.since)}`, `${link("disconnect")}&app=${encodeURIComponent(a.name)}`)).join("")}</div>
<div class="end">${quiet(PATH, "Back")}</div>`,
  });
}

/** `gone` was just disconnected: Cloudflare's list can still have it for a minute. */
async function aboutAssistants(env: Env, version: string, gone?: string, note?: Note): Promise<Response> {
  const [login, connected] = await Promise.all([vaultOf(env).loginInfo(), assistants(env)]);
  if (!connected) return list(env, version);
  return connectedList(connected.filter((a) => a.name !== gone), login?.timeZone ?? "UTC", note);
}

async function aboutOne(env: Env, version: string, name: string): Promise<Response> {
  if (!(await assistants(env))?.some((a) => a.name === name)) return aboutAssistants(env, version);
  return question({
    title: `Disconnect ${name}?`,
    body: `<p>It can't see or change the watches any more. You can connect it again.</p>
<form method="post" action="${link("assistants")}">${action("disconnect")}${hiddenField("app", name)}<div class="end"><button class="go">Disconnect</button>${quiet(link("assistants"), "Keep it")}</div></form>`,
  });
}

async function disconnect(env: Env, name: string): Promise<void> {
  const grants = (await assistants(env))?.find((a) => a.name === name)?.grants ?? [];
  await Promise.all(grants.map((id) => env.OAUTH_PROVIDER?.revokeGrant(id, "owner")));
}

async function aboutTime(env: Env, version: string, typed?: string): Promise<Response> {
  const login = await vaultOf(env).loginInfo();
  if (!login) return list(env, version);
  return question({
    title: "Which city's time do you use?",
    ...(typed !== undefined && { error: "We don't know that city. Try a big one with the same time, like London." }),
    body: `<p>Now: ${escapeHtml(cityOf(login.timeZone))}, ${localTime(Date.now(), login.timeZone).slice(11, 16)}.</p>
<form method="post">${action("time")}<div class="fields">${field({ name: "city", label: "City", value: typed ?? "", autocomplete: "address-level2", wrong: typed !== undefined, attributes: `list="cities"` })}</div>
<datalist id="cities">${cities()
      .map((c) => `<option value="${escapeHtml(c)}">`)
      .join("")}</datalist>
<div class="end"><button class="go">Save</button>${quiet(PATH, "Back")}</div></form>`,
  });
}

/** Cloudflare's Deploy button leaves the update job out of the copy it makes; only the owner can add it. */
async function aboutUpdates(env: Env, version: string): Promise<Response> {
  if (!env.UPDATES_OFF) return list(env, version);
  const [, repo, branch] = /^([^#]*)#?(.*)$/.exec(env.UPDATES_OFF)!;
  const github = prefilledUrl(repo, branch, updateWorkflow);
  const why = ask("What does it do?", "Your server looks for a new version every day and installs it. Whoever makes it could then change what your server does, so turn it on only if you trust them. Without it, nothing changes, also when Xplora does and this stops working.");
  if (!github) {
    return question({
      title: "Turn on updates",
      body: `<ol><li>Open your copy on GitHub.</li><li>Add a file named <b>${WORKFLOW_PATH}</b>.</li><li>Put in it what's in <b>${TEMPLATE_PATH}</b>.</li><li>Wait a few minutes.</li></ol><div class="end">${quiet(PATH, "Back")}${why}</div>`,
    });
  }
  return question({
    title: "Turn on updates",
    body: `<ol><li>Open GitHub. It's all filled in.</li><li>Press <b>Commit changes…</b></li><li>Press <b>Commit changes</b> again.</li><li>Wait a few minutes.</li></ol>
<div class="end"><a class="go" href="${escapeHtml(github)}" target="_blank" rel="noreferrer">Open GitHub</a>${quiet(PATH, "Back")}${why}</div>`,
  });
}

function show(url: URL, env: Env, version: string): Promise<Response> | Response {
  switch (url.searchParams.get("show")) {
    case "login":
      return aboutLogin(env);
    case "again":
      return loginQuestion(env);
    case "remove":
      return removeLogin(env);
    case "assistants":
      return aboutAssistants(env, version);
    case "disconnect":
      return aboutOne(env, version, url.searchParams.get("app") ?? "");
    case "time":
      return aboutTime(env, version);
    case "updates":
      return aboutUpdates(env, version);
    default:
      return list(env, version);
  }
}

/** The cookie for whoever just entered the PIN, or just chose it (./local/app.ts). */
export const openSettings = (request: Request, env: Env): Promise<string> => givePass(request, env, PATH, PASS);

export async function handleSetup(request: Request, env: Env, version: string): Promise<Response> {
  if (!pinConfigured(env)) return noPinPage();
  const url = new URL(request.url);
  if (request.method === "GET") return (await hasPass(request, env, PATH, PASS)) ? show(url, env, version) : pinPage(env);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const data = sameOrigin(request) ? await request.formData().catch(() => null) : null;
  if (!data) return pinPage(env, "That didn't work. Enter your PIN and try again.");
  // From ./local/choose-pin.ts, a second click or another tab. Not whether it's the right one: only the limited form below says that.
  if (data.has("new-pin")) return pinPage(env, "You already have a PIN. Enter the first one you chose.");
  if (data.get("action") === "pin") {
    const pin = await checkPin(env, request, String(data.get("pin") ?? ""));
    if (!pin.ok) return pinPage(env, pin.message);
    const res = await show(url, env, version);
    res.headers.append("Set-Cookie", await openSettings(request, env));
    return res;
  }
  if (!(await hasPass(request, env, PATH, PASS))) return pinPage(env, "That took a while. Enter your PIN again.");
  switch (data.get("action")) {
    case "login": {
      const saved = await logIn(request, env, data);
      return saved.ok ? loggedIn(env) : loginQuestion(env, { sent: data, refused: saved });
    }
    case "forget":
      await vaultOf(env).forgetLogin();
      return list(env, version, "Login removed", await comesBack(env));
    case "disconnect": {
      const name = String(data.get("app") ?? "");
      await disconnect(env, name);
      return aboutAssistants(env, version, name, "Disconnected. It can take a minute.");
    }
    case "time": {
      const typed = String(data.get("city") ?? "");
      const timeZone = timeZoneOf(typed);
      if (!timeZone) return aboutTime(env, version, typed);
      await vaultOf(env).setTimeZone(timeZone);
      return list(env, version, "Time zone changed");
    }
    case "done":
      return page({ title: "Settings are closed", body: `<p>You can close this page.</p><div class="end">${quiet(PATH, "Open them again")}</div>`, headers: { "Set-Cookie": endPass(request, PATH) } });
    default:
      return list(env, version);
  }
}
