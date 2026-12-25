/**
 * Xplora's private GraphQL API, as its web app uses it. Two layers of auth:
 * a key that names the app on every request, and the person's token once
 * signed in. Errors arrive as HTTP 200 with a code.
 */
const ENDPOINT = "https://api.prod.myxplora.com/api/";
/** Xplora's web app's own key: it names the app, not a person. A sign-in with it leaves the phone app signed in. */
const APP = { key: "63fa1d10289711ea80b5992f808043b2", secret: "27ed7670379511eab4a0f367f8eb1312", client: "WEB" };
const TIMEOUT_MS = 20_000;
/** A dead token, a wrong password, a blocked account and a retired app key all get this code. */
const AUTH_REFUSED = "E000004";
const EXPLAINED: Record<string, string> = {
  E100008: "Xplora couldn't retrieve this message. It may have been deleted.",
  // Seen once: adding a zone to an older watch right after removing one
  E200011: "Xplora refused it for now (E200011), as it can right after another change to the same watch. It can be tried again in a few minutes.",
};

export interface Login {
  email?: string;
  /** Digits of the country code, without + */
  countryCode?: string;
  phone?: string;
  /** What Xplora takes instead of the password; it can sign in, so it's kept as secret as one */
  passwordMd5: string;
  timeZone: string;
}

export interface Session {
  token: string;
  userId: string;
  /** Epoch ms */
  expiresAt: number;
  signedInAt: number;
}

export type XploraFailure = "auth" | "slow-down" | "refused" | "unreachable";

export class XploraError extends Error {
  constructor(
    readonly kind: XploraFailure,
    message: string,
    /** The request may have been carried out although no answer came */
    readonly maybeDone = false,
    /** Xplora's own */
    readonly code?: string,
  ) {
    super(message);
    this.name = "XploraError";
  }
}

/** Epoch ms from Xplora's times, which are seconds, milliseconds or numeric strings. */
export function epochMs(v: unknown): number | null {
  const n = Number(v);
  if (v == null || v === "" || !Number.isFinite(n) || n <= 0) return null;
  return n < 1e11 ? n * 1000 : n;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const SIGN_IN = `mutation signInWithEmailOrPhone($countryPhoneNumber: String, $phoneNumber: String, $password: String!, $emailAddress: String, $client: ClientType!, $userLang: String!, $timeZone: String!) {
  signInWithEmailOrPhone(countryPhoneNumber: $countryPhoneNumber, phoneNumber: $phoneNumber, password: $password, emailAddress: $emailAddress, client: $client, userLang: $userLang, timeZone: $timeZone) { token expireDate user { id } }
}`;
const ACCOUNT_EXISTS = `query CheckEmailOrPhoneExist($type: UserContactType!, $email: String, $countryCode: String, $phoneNumber: String) {
  checkEmailOrPhoneExist(type: $type, email: $email, countryCode: $countryCode, phoneNumber: $phoneNumber)
}`;

export class XploraApi {
  constructor(
    private fetcher: Fetcher = (url, init) => fetch(url, init),
    private now: () => number = Date.now,
  ) {}

  /** One sign-in, never retried. */
  async signIn(login: Login): Promise<Session> {
    const data = await this.post(this.open(), "signInWithEmailOrPhone", SIGN_IN, {
      countryPhoneNumber: login.countryCode ?? null,
      phoneNumber: login.phone ?? null,
      emailAddress: login.email ?? null,
      password: login.passwordMd5,
      client: APP.client,
      userLang: "en-GB",
      timeZone: login.timeZone,
    });
    // No word about the sign-in isn't a no. A null is one, or could be: trying on could get the account blocked
    if (data["signInWithEmailOrPhone"] === undefined) throw new XploraError("unreachable", "Xplora's answer to the sign-in said nothing about it. Try again in a few minutes.");
    const s = data["signInWithEmailOrPhone"] as { token?: string; expireDate?: unknown; user?: { id?: string } } | null;
    if (!s?.token || !s.user?.id) throw new XploraError("auth", "Xplora didn't sign this account in.");
    const now = this.now();
    return { token: s.token, userId: s.user.id, expiresAt: epochMs(s.expireDate) ?? now + 86_400_000, signedInAt: now };
  }

  /** Whether the app key still works and whether the account exists; sends no password. */
  async checkAccount(login: Login): Promise<"key-refused" | "unknown-account" | "exists"> {
    try {
      const data = await this.post(this.open(), "CheckEmailOrPhoneExist", ACCOUNT_EXISTS, {
        type: login.email ? "EMAIL" : "PHONE",
        email: login.email ?? "",
        countryCode: login.countryCode ?? "",
        phoneNumber: login.phone ?? "",
      });
      return data["checkEmailOrPhoneExist"] === false ? "unknown-account" : "exists";
    } catch (err) {
      if (err instanceof XploraError && err.kind === "auth") return "key-refused";
      throw err;
    }
  }

  call(session: Session, operationName: string, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.post(`Bearer ${session.token}:${APP.secret}`, operationName, query, variables);
  }

  private open(): string {
    return `Open ${APP.key}:${APP.secret}`;
  }

  private async post(auth: string, operationName: string, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    const now = this.now();
    let res: Response;
    let body: { data?: Record<string, unknown> | null; errors?: { code?: string }[] };
    try {
      res = await this.fetcher(ENDPOINT, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "content-type": "application/json",
          "user-agent": "xplora-mcp-app (self-hosted)",
          "h-backdoor-authorization": auth,
          "h-date": new Date(now).toUTCString(),
          "h-tid": String(Math.floor(now / 1000)),
          "accept-language": "en-GB",
        },
        body: JSON.stringify({ operationName, query, variables }),
      });
      if (res.status === 429 || res.status === 403) {
        throw new XploraError("slow-down", "Xplora is turning this server's requests away right now. Leave it for an hour or more before trying again.");
      }
      body = (await res.json()) as typeof body;
    } catch (err) {
      if (err instanceof XploraError) throw err;
      throw new XploraError("unreachable", "Xplora didn't give a readable answer.", true);
    }
    const codes = (body.errors ?? []).map((e) => e.code ?? "");
    if (codes.includes(AUTH_REFUSED)) throw new XploraError("auth", "Xplora refused the sign-in.");
    const data = body.data ?? {};
    if (codes.length && !Object.values(data).some((v) => v != null)) {
      const code = codes[0] ?? "";
      // Its own failure can come after it did something, unlike a refusal
      const failed = res.status >= 500;
      const why = `Xplora ${failed ? "failed at" : "refused"} the request${code && ` (${code})`}.`;
      throw new XploraError("refused", failed ? why : (EXPLAINED[code] ?? why), failed, code);
    }
    if (!res.ok) throw new XploraError("unreachable", `Xplora answered with an error (HTTP ${res.status}).`, true);
    return data;
  }
}
