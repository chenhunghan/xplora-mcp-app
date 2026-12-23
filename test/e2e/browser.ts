/** What a person does on the server's own pages, and an app that signs in through them. */
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";

export const PIN = "246810";

export class Browser {
  private cookies = new Map<string, { path: string; value: string }>();

  constructor(private origin: string) {}

  async open(url: string): Promise<{ status: number; html: string }> {
    return this.read(await fetch(new URL(url, this.origin), { headers: this.headers(url), redirect: "manual" }));
  }

  /** Posts a form of one of the server's pages. */
  async submit(path: string, fields: Record<string, string>): Promise<{ status: number; html: string }> {
    return this.read(await fetch(new URL(path, this.origin), { method: "POST", headers: { ...this.headers(path), Origin: this.origin }, body: new URLSearchParams(fields), redirect: "manual" }));
  }

  private headers(url: string): Record<string, string> {
    const { pathname } = new URL(url, this.origin);
    const sent = [...this.cookies].filter(([, c]) => pathname === c.path).map(([name, c]) => `${name}=${c.value}`);
    return sent.length ? { Cookie: sent.join("; ") } : {};
  }

  private async read(res: Response) {
    for (const set of res.headers.getSetCookie()) {
      const [, name, value, path, age] = /^([^=]+)=([^;]*);.*Path=([^;]+); Max-Age=(\d+)/.exec(set)!;
      if (age === "0") this.cookies.delete(name!);
      else this.cookies.set(name!, { path: path!, value: value! });
    }
    return { status: res.status, html: await res.text() };
  }
}

const unescape = (s: string) => s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'");

/** Connects an app as Claude would: finds the sign-in, registers, and has the owner enter the PIN, and `login` where the server has none. It speaks the newest protocol that both know, or the old one. */
export async function connectApp(origin: string, browser: Browser, login?: { account: string; password: string }, mode: "auto" | "legacy" = "auto"): Promise<Client> {
  let registration: Parameters<NonNullable<OAuthClientProvider["saveClientInformation"]>>[0] | undefined;
  let tokens: Parameters<OAuthClientProvider["saveTokens"]>[0] | undefined;
  let verifier = "";
  let signIn: URL | undefined;
  let discovery: Parameters<NonNullable<OAuthClientProvider["saveDiscoveryState"]>>[0] | undefined;
  const authProvider: OAuthClientProvider = {
    redirectUrl: "http://localhost:9/callback",
    clientMetadata: { client_name: "End-to-end test", redirect_uris: ["http://localhost:9/callback"], token_endpoint_auth_method: "none" },
    clientInformation: () => registration,
    saveClientInformation: (c) => void (registration = c),
    tokens: () => tokens,
    saveTokens: (t) => void (tokens = t),
    redirectToAuthorization: (url) => void (signIn = url),
    saveCodeVerifier: (v) => void (verifier = v),
    codeVerifier: () => verifier,
    saveDiscoveryState: (d) => void (discovery = d),
    discoveryState: () => discovery,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL("/mcp", origin), { authProvider });
  const client = () => new Client({ name: "e2e", version: "1" }, { versionNegotiation: { mode } });

  const first = transport();
  const refused = await client()
    .connect(first)
    .then(
      () => null,
      (e: unknown) => e,
    );
  if (!(refused instanceof UnauthorizedError) || !signIn) throw new Error(`Expected to be sent to sign in, got: ${String(refused)}`);

  const form = await browser.open(signIn.href);
  const tx = /name="tx" value="([^"]+)"/.exec(form.html)?.[1];
  if (!tx) throw new Error(`No sign-in form: HTTP ${form.status} ${form.html}`);
  let done = await browser.submit("/authorize", { tx: unescape(tx), pin: PIN });
  if (login) {
    if (!done.html.includes("Log in to Xplora")) throw new Error(`Not asked to log in: HTTP ${done.status} ${done.html}`);
    // A double click: the browser shows the second answer
    [, done] = await Promise.all([1, 2].map(() => browser.submit("/authorize", { tx: unescape(tx), ...login }))) as [typeof done, typeof done];
  }
  const back = /<a class="go" href="([^"]+)">Go back/.exec(done.html)?.[1];
  if (!back) throw new Error(`Not signed in: HTTP ${done.status} ${done.html}`);
  await first.finishAuth(new URL(unescape(back)).searchParams);

  const connected = client();
  await connected.connect(transport());
  return connected;
}
