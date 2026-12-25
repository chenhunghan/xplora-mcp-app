/** "Log in to Xplora": the last step of connecting an assistant while no login is saved, and a question of its own in settings. */
import { createHash } from "node:crypto";
import type { Saved } from "./account.js";
import { accountOf, vaultOf, type Env } from "./env.js";
import { ask, escapeHtml, field, page, takesLong } from "./html.js";
import { validTimeZone } from "./time.js";
import type { Login } from "./xplora/api.js";
import { children } from "./xplora/read.js";

type Refused = Exclude<Saved, { ok: true }>;

interface LoginStep {
  /** What was sent, to keep the email or phone number after a mistake. Never the password. */
  sent?: FormData;
  refused?: Refused;
  /** Xplora stopped accepting the saved one */
  expired?: boolean;
  /** Trusted HTML: the form's hidden fields, a link under it, and a note above the heading */
  hidden: string;
  under?: string;
  above?: string;
  headers?: HeadersInit;
}

export function loginPage(env: Env, { sent, refused, expired, hidden, under = "", above, headers }: LoginStep): Response {
  return page({
    title: "Log in to Xplora",
    referrerPolicy: "same-origin",
    ...(headers && { headers }),
    ...(above && { above }),
    ...(refused && { status: 400, error: refused.message }),
    body: `${refused ? "" : `<p>${expired ? "Xplora doesn't accept your saved login any more. Did your password change?" : "The same login as in the Xplora app."}</p>`}
<form method="post">${hidden}<div class="fields">${field({
      name: "account",
      label: "Email or phone",
      value: String(sent?.get("account") ?? ""),
      autocomplete: "username",
      wrong: refused?.field === "account",
      attributes: `autocapitalize="none" spellcheck="false"`,
    })}${field({ name: "password", label: "Password", type: "password", autocomplete: "current-password", wrong: refused?.field === "password" })}</div>
<div class="end"><button class="go"${takesLong("Logging in…", "Still logging in. It's taking longer than usual.")}>Log in</button>${ask("Is my password safe?", `It goes only from ${env.LOCAL ? "this computer" : "your own server"} to Xplora. The password itself isn't kept there, but a scrambled form of it that can log in too, so that's kept encrypted.`)}${under}</div></form>`,
  });
}

/** Digits only. Calling codes are such that no code starts with another one. */
const CALLING_CODE = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;

/** A phone number with its country code, however it's spaced: +358 40 123 4567, 00358401234567, +358 (0)40 1234567. */
function phoneNumber(typed: string): { countryCode: string; phone: string } | null {
  const [, digits] = /^(?:\+|00)([\d\s().-]+)$/.exec(typed.replace("(0)", "")) ?? [];
  const all = digits?.replace(/\D/g, "") ?? "";
  const countryCode = CALLING_CODE.exec(all)?.[0] ?? "";
  const phone = all.slice(countryCode.length);
  return phone.length >= 4 && all.length <= 15 ? { countryCode, phone } : null;
}

/** The login from the form, or what's wrong with it. */
export function readLogin(data: FormData, timeZone: string): Login | Refused {
  const account = String(data.get("account") ?? "").trim();
  const password = String(data.get("password") ?? "");
  const who = /^\S+@\S+$/.test(account) ? { email: account } : phoneNumber(account);
  if (!who) {
    const message = /[a-z@]/i.test(account) ? "That email isn't complete. Write all of it, like name@example.com." : "Start your phone number with + and your country's code, like +358 40 123 4567.";
    return { ok: false, field: "account", message };
  }
  if (!password) return { ok: false, field: "password", message: "Enter your Xplora password." };
  return { ...who, passwordMd5: createHash("md5").update(password).digest("hex"), timeZone };
}

/** Where the person is, as far as Cloudflare knows, else this computer's. It can be changed in settings. */
function timeZoneHere(request: Request): string {
  const here = String((request as { cf?: { timezone?: unknown } }).cf?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  return validTimeZone(here) ? here : "UTC";
}

/** Logs in to Xplora with what the form sent, and keeps it if that worked. */
export async function logIn(request: Request, env: Env, data: FormData): Promise<Saved> {
  const vault = vaultOf(env);
  const login = readLogin(data, (await vault.loginInfo())?.timeZone ?? timeZoneHere(request));
  return "ok" in login ? login : vault.saveLogin(login);
}

/** What this server should still take off a watch but can't: all of it without a login, else what's on a watch that the login doesn't have. */
export async function comesBack(env: Env, loggedIn = false): Promise<string> {
  const account = accountOf(env);
  // The login is saved or removed by now, so a Durable Object that restarts mustn't stop the page
  const unknown = () => undefined;
  let left = await account.temporary().catch(unknown);
  const kids = loggedIn && left?.length ? await account.request("devices").catch(unknown) : undefined;
  if (kids?.ok) left = left?.filter((t) => !children(kids.data).some((c) => c.uid === t.uid));
  if (left && !left.length) return "";
  const [school, alarm] = (["silentTime", "alarm"] as const).map((kind) => !left || left.some((t) => t.kind === kind));
  if (!left || (loggedIn && !kids?.ok)) return `<p class="warn">If ${school && alarm ? "school mode or an alarm" : school ? "school mode" : "an alarm"} comes back next week, remove it in the Xplora app.</p>`;
  const what = school && alarm ? "School mode and an alarm" : school ? "School mode" : "An alarm";
  return `<p class="warn">${loggedIn ? "This login doesn't have all your watches. " : ""}${what} will come back every week. Remove ${school && alarm ? "them" : "it"} in the Xplora app.</p>`;
}

export const hiddenField = (name: string, value: string): string => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
