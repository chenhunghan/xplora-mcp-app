import { afterEach, describe, expect, it, vi } from "vitest";
import { Sealer } from "../src/crypto.js";
import { vaultOf, type Env } from "../src/env.js";
import worker from "../src/index.js";
import { readLogin } from "../src/login.js";
import { handleMedia, mediaLink, mediaType } from "../src/media.js";
import { cityOf, timeZoneOf } from "../src/time.js";
import { EMAIL, PASSWORD } from "./emulator/xplora.js";
import { login } from "./support/family.js";
import { seePage } from "./support/pages.js";
import { CLAUDE, hidden, linkTo, LOCAL, ORIGIN, PIN, site } from "./support/site.js";

const connectAt = (redirect: string, name = "Some name") => `/authorize?client_id=${encodeURIComponent(name)}&redirect_uri=${encodeURIComponent(redirect)}`;
const LOGIN = { account: EMAIL, password: PASSWORD };
const MIN = 60_000;

afterEach(() => void vi.useRealTimers());

/** Only Date: what waits for a timer goes on as usual. */
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + ms);
};

describe("the first visit", () => {
  it("asks which assistant, copies the address, then says where it goes", async () => {
    const me = site().browser();
    const first = await seePage(await me.open("/"), "First visit", "1 Assistant");
    expect(first).toContain("1.2.3");
    expect(linkTo(first, "Settings")).toBe("/setup");
    for (const [name, copied, open] of [
      ["Claude", `${ORIGIN}/mcp`, "https://claude.ai/customize/connectors"],
      ["ChatGPT", `${ORIGIN}/mcp`, "https://chatgpt.com/plugins"],
      ["Muse", `Install xplora-mcp-app. My server is ${ORIGIN}. Follow ${ORIGIN}/muse.md for the setup.`, ""],
      ["Another one", `${ORIGIN}/mcp`, ""],
    ] as const) {
      const res = await me.open(linkTo(first, name));
      const second = await seePage(res, "First visit", `2 ${name}: copy`);
      expect([second.includes(`data-copy="${copied}"`), second.includes(`<p class="say">${copied}</p>`)]).toEqual([true, true]);
      expect(res.headers.get("Content-Security-Policy")).toMatch(/script-src 'sha256-/);
      const third = await seePage(await me.open(linkTo(second, "Copy")), "First visit", `3 ${name}: add`);
      expect(linkTo(third, "Open")).toBe(open);
      expect(linkTo(third, "Copy it again")).toBe(linkTo(first, name));
    }
  });

  it("starts over for an assistant it doesn't know", async () => {
    for (const path of ["/?for=toString", "/?for=x&copied"]) expect(await (await site().browser().open(path)).text()).toContain("Which assistant");
  });

  it("says how to add a PIN while there's none, or one that's too short, on every page", async () => {
    for (const pin of ["", "1234"]) {
      const me = site(undefined, { OWNER_PIN: pin }).browser();
      for (const path of ["/", "/setup", connectAt(CLAUDE)]) {
        const res = await me.open(path);
        expect(res.status).toBe(503);
        const html = pin === "" && path === "/" ? await seePage(res, "First visit", "No PIN yet", { technical: true }) : await res.text();
        expect(html).toContain("at least 6 characters");
      }
    }
  });
});

describe("connecting an assistant", () => {
  it("asks for the PIN and the Xplora login in one visit, and goes back", async () => {
    const { browser, xplora, account, oauth } = site();
    const me = browser();
    const asked = await seePage(await me.open(connectAt(CLAUDE)), "Connect", "1 PIN");
    expect(asked).toContain("Let Claude see your kids&#39; watches?");
    const tx = hidden(asked, "tx");
    const wrong = await me.submit("/authorize", { tx, pin: "000000" });
    expect([wrong.status, me.cookies.size]).toEqual([400, 0]);
    expect(await seePage(wrong, "Connect", "1 wrong PIN")).toContain("That PIN isn&#39;t right. Try again.");

    const second = await seePage(await me.submit("/authorize", { tx, pin: PIN }), "Connect", "2 Log in");
    expect([second.includes("Log in to Xplora"), hidden(second, "tx")]).toEqual([true, tx]);
    expect(second).toContain(`data-busy="Logging in…" data-still="Still logging in. It&#39;s taking longer than usual."`);
    const send = (fields: object) => me.submit("/authorize", { tx, ...LOGIN, ...fields });
    const noCode = await seePage(await send({ account: "040 1234567" }), "Connect", "2 no country code");
    expect(noCode).toMatch(/id="account"[^>]* value="040 1234567"[^>]*aria-invalid/);
    expect(await seePage(await send({ account: "someone@example.com" }), "Connect", "2 unknown email")).toMatch(/id="account"[^>]*aria-invalid/);
    const refused = await seePage(await send({ password: "not this one" }), "Connect", "2 wrong password");
    expect(refused).toMatch(new RegExp(`id="account"[^>]* value="${EMAIL}"`));
    expect(refused).toMatch(/id="password"[^>]*aria-invalid/);
    expect(refused).not.toContain("not this one");
    xplora.failNext = () => "drop";
    expect(await seePage(await send({}), "Connect", "2 no answer")).toContain("Xplora didn&#39;t answer");
    expect(oauth.grants).toEqual([]);

    const done = await seePage(await send({}), "Connect", "3 Done");
    expect(done).toContain(`http-equiv="refresh" content="0;url=${CLAUDE}?code=grant-1&amp;state=s"`);
    expect(linkTo(done, "Go back to Claude")).toBe(`${CLAUDE}?code=grant-1&state=s`);
    expect(oauth.grants).toMatchObject([{ metadata: { client: "Claude" } }]);
    expect(await account.loginInfo()).toMatchObject({ timeZone: "Europe/Helsinki", refused: false });
    expect(me.cookies.size).toBe(0);
  });

  it("needs only the PIN once there's a login, and a new login when Xplora refused it since", async () => {
    const { browser, xplora, account, clock } = site();
    const me = browser();
    const connect = async () => me.submit("/authorize", { tx: hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx"), pin: PIN });
    const first = await connect();
    await me.submit("/authorize", { tx: hidden(await first.text(), "tx"), ...LOGIN });
    expect(await (await connect()).text()).toContain("Done.");

    clock.now += 40 * 86_400_000;
    xplora.password = "changed";
    await account.request("devices");
    const again = await seePage(await connect(), "Connect", "2 Log in, when the saved one stopped working");
    expect(again).toContain("Did your password change?");
    expect(await (await me.submit("/authorize", { tx: hidden(again, "tx"), account: EMAIL, password: "changed" })).text()).toContain("Done.");
  });

  it("names who gets access by its address, never by what it calls itself", async () => {
    const me = site().browser();
    const names = { "https://claude.com/api/mcp/auth_callback": "Claude", "https://chatgpt.com/connector_platform_oauth_redirect": "ChatGPT", "https://agent.meta.ai/api/hatch/oauth/callback": "Muse" };
    for (const [address, name] of Object.entries(names)) expect(await seePage(await me.open(connectAt(address, "Evil")), "Connect", `1 PIN, for ${name}`)).toContain(`Let ${name} see`);
    const computer = await me.open(connectAt("http://localhost:9/callback", "Claude <b>"));
    expect(await seePage(computer, "Connect", "1 PIN, for an app on a computer")).toContain("Let an app on this computer see your kids&#39; watches?</h1><p>It calls itself Claude &lt;b&gt;.");
    for (const address of ["https://app.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/x", "https://chatgpt.com/aip/g-1/oauth/callback"]) {
      const html = await seePage(await me.open(connectAt(address, "Claude")), "Connect", `1 PIN, for an unknown app at ${new URL(address).hostname}`);
      expect(html).toContain(`Let ${new URL(address).hostname} see`);
      expect(html).toContain("We don't know this app.");
    }
  });

  it("still says who it is after a wrong PIN", async () => {
    const me = site().browser();
    for (const [address, said] of [["http://localhost:9/callback", "It calls itself Some name."], ["https://app.example/back", "We don't know this app."]] as const) {
      const tx = hidden(await (await me.open(connectAt(address))).text(), "tx");
      expect(await seePage(await me.submit("/authorize", { tx, pin: "0" }), "Connect", `1 wrong PIN, for ${new URL(address).hostname}`)).toContain(said);
    }
  });

  it("changes nothing after No, and tells the assistant, but sends nobody to an address it doesn't know", async () => {
    const { browser, oauth } = site();
    const me = browser();
    for (const address of [CLAUDE, "http://localhost:9/callback"]) {
      const asked = await (await me.open(connectAt(address))).text();
      const again = await (await me.submit("/authorize", { tx: hidden(asked, "tx"), pin: "0" })).text();
      for (const html of [asked, again]) expect(linkTo(html, "No")).toBe(`${address}?error=access_denied&state=s`);
    }
    const no = await me.open(linkTo(await (await me.open(connectAt("https://app.example/back"))).text(), "No"));
    expect(await seePage(no, "Connect", "No")).toContain("OK, nothing was connected.");
    expect(oauth.grants).toEqual([]);
  });

  it("says how to start again when the request is wrong, old, or comes too often", async () => {
    const me = site().browser();
    const wrong = await me.open("/authorize");
    expect(wrong.status).toBe(400);
    expect(await seePage(wrong, "Connect", "Not a request")).toContain("connect again");
    expect((await me.submit("/authorize", { pin: PIN, tx: "made up" })).status).toBe(400);
    const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
    for (let i = 0; i < 18; i++) await me.open(connectAt(CLAUDE));
    const many = await me.open(connectAt(CLAUDE));
    expect(many.status).toBe(429);
    await seePage(many, "Connect", "Too often");
    later(15 * MIN + 1);
    expect(await seePage(await me.submit("/authorize", { pin: PIN, tx }), "Connect", "Open too long")).toContain("Go back to Claude");
  });

  it("says so when it can't be finished", async () => {
    const { browser, oauth, account } = site();
    await account.saveLogin(login());
    const me = browser();
    const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
    oauth.completeAuthorization = () => Promise.reject(new Error("gone"));
    const res = await me.submit("/authorize", { tx, pin: PIN });
    expect(res.status).toBe(400);
    expect(await seePage(res, "Connect", "Can't finish")).toContain("Go back to Claude and connect again.");
  });
});

describe("the PIN, once it was right", () => {
  /** Up to the question for the Xplora login */
  const started = async () => {
    const s = site();
    const me = s.browser();
    const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
    const html = await (await me.submit("/authorize", { tx, pin: PIN })).text();
    return { ...s, me, tx, html };
  };
  const asksForPin = expect.stringContaining("Enter your PIN again.");

  it("isn't in the page: whoever has a copy of the form still needs the PIN", async () => {
    const { browser, xplora, oauth, me, tx, html } = await started();
    expect(hidden(html, "tx")).toBe(tx);
    for (const { value } of me.cookies.values()) expect(html).not.toContain(value);
    const other = await browser({ ip: "198.51.100.1" }).submit("/authorize", { tx, ...LOGIN });
    expect(await seePage(other, "Connect", "1 PIN again")).toEqual(asksForPin);
    expect([xplora.signIns, oauth.grants]).toEqual([0, []]);
  });

  it("counts for that one app only", async () => {
    const { me, xplora, oauth } = await started();
    const other = hidden(await (await me.open(connectAt("https://app.example/back"))).text(), "tx");
    expect(await (await me.submit("/authorize", { tx: other, ...LOGIN })).text()).toEqual(asksForPin);
    expect([xplora.signIns, oauth.grants]).toEqual([0, []]);
  });

  it("counts for one page only: settings and connecting each ask for it", async () => {
    const { me, tx } = await started();
    const connect = me.cookies.get("xplora_authorize")!.value;
    await me.submit("/setup", { action: "pin", pin: PIN });
    const settings = me.cookies.get("xplora_setup")!.value;
    me.cookies.set("xplora_authorize", { path: "/authorize", value: settings });
    me.cookies.set("xplora_setup", { path: "/setup", value: connect });
    expect(await (await me.submit("/authorize", { tx, ...LOGIN })).text()).toEqual(asksForPin);
    expect(await (await me.open("/setup")).text()).toContain("Your PIN");
  });

  it("is in cookies that scripts and other sites never get, over HTTPS", async () => {
    const { browser } = site();
    const tx = hidden(await (await browser().open(connectAt(CLAUDE))).text(), "tx");
    for (const [path, fields] of [["/setup", { action: "pin" }], ["/authorize", { tx }]] as const) {
      const res = await browser().submit(path, { ...fields, pin: PIN } as Record<string, string>);
      expect(res.headers.get("Set-Cookie")).toMatch(new RegExp(`^xplora_${path.slice(1)}=\\S+; HttpOnly; Secure; SameSite=Strict; Path=${path}; Max-Age=900$`));
    }
  });

  it("isn't taken from another site's form", async () => {
    const { browser, oauth } = site();
    const me = browser();
    const evil = { Origin: "https://evil.example" };
    const settings = await me.submit("/setup", { action: "pin", pin: PIN }, evil);
    expect(await seePage(settings, "Settings", "1 PIN, from another site")).toContain("Enter your PIN and try again.");
    const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
    expect((await me.submit("/authorize", { tx, pin: PIN }, evil)).status).toBe(403);
    expect([settings.status, me.cookies.size, oauth.grants]).toEqual([400, 0, []]);
  });

  it("makes a double click one sign-in to Xplora, right or wrong", async () => {
    const { me, tx, xplora } = await started();
    xplora.answerMs = 50;
    const twice = async (password: string) => Promise.all((await Promise.all([1, 2].map(() => me.submit("/authorize", { tx, account: EMAIL, password })))).map((r) => r.text()));
    for (const html of await twice("wrong")) expect(html).toContain("accept that password");
    expect(xplora.signIns).toBe(1);
    for (const html of await twice(PASSWORD)) expect(html).toContain("Done.");
    expect(xplora.signIns).toBe(2);
  });

  it("is asked for again when an old form is sent once more with the back button", async () => {
    const { me, tx, xplora } = await started();
    expect(await (await me.submit("/authorize", { tx, ...LOGIN })).text()).toContain("Done.");
    expect(await (await me.submit("/authorize", { tx, ...LOGIN })).text()).toEqual(asksForPin);
    expect(await (await me.submit("/authorize", { tx, pin: PIN })).text()).toContain("Done.");
    expect(xplora.signIns).toBe(1);
  });
});

describe("wrong PINs", () => {
  it("lock an address out after five, even for the right PIN, and let it back in later", async () => {
    const clock = { now: Date.now() };
    const { browser } = site(clock);
    const pin = async (value: string, ip?: string) => browser({ ip }).submit("/setup", { action: "pin", pin: value });
    for (let i = 0; i < 5; i++) expect(await (await pin("000000")).text()).toContain("isn&#39;t right");
    expect(await seePage(await pin(PIN), "Settings", "1 locked out")).toContain("Too many wrong PINs. Try again in 15 minutes.");
    expect(await (await pin(PIN, "198.51.100.1")).text()).toContain("Not logged in yet");
    clock.now += 15 * MIN + 1;
    expect(await (await pin(PIN)).text()).toContain("Not logged in yet");
  });

  it("lock everyone out after twenty in a day, on every page, until a new one is set", async () => {
    const { browser, env } = site();
    for (let i = 0; i < 20; i++) await browser({ ip: `203.0.113.${i}` }).submit("/setup", { action: "pin", pin: "000000" });
    const me = browser({ ip: "198.51.100.1" });
    const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
    expect(await seePage(await me.submit("/authorize", { tx, pin: PIN }), "Connect", "1 locked out")).toContain("Too many wrong PINs. Try again in 24 hours.");
    env.OWNER_PIN = "135791";
    expect(await (await me.submit("/setup", { action: "pin", pin: "135791" })).text()).toContain("Not logged in yet");
  });
});

describe("settings", () => {
  const opened = async (extra: Partial<Env> = {}) => {
    const s = site(undefined, extra);
    const me = s.browser();
    const html = await (await me.submit("/setup", { action: "pin", pin: PIN })).text();
    const go = async (from: string, text: string, step: string, o = {}) => seePage(await me.open(linkTo(from, text)), "Settings", step, o);
    return { ...s, me, html, go };
  };

  it("are a list behind the PIN", async () => {
    const me = site().browser();
    await seePage(await me.open("/setup"), "Settings", "1 PIN");
    await seePage(await me.submit("/setup", { action: "pin", pin: "000000" }), "Settings", "1 wrong PIN");
    const list = await seePage(await me.submit("/setup", { action: "pin", pin: PIN }), "Settings", "2 List, nothing yet");
    expect([linkTo(list, "Xplora login"), linkTo(list, "Assistants"), linkTo(list, "Time zone"), linkTo(list, "Updates")]).toEqual(["/setup?show=login", "/setup?show=assistants", "", ""]);
    const closed = await me.submit("/setup", { action: "done" });
    await seePage(closed, "Settings", "Closed");
    expect(await (await me.open("/setup")).text()).toContain("Your PIN");
  });

  it("go on to the question that was open when the PIN ran out, and forget it after 15 minutes", async () => {
    const { me } = await opened();
    later(15 * MIN + 1);
    const over = await me.submit("/setup?show=login", { action: "login", ...LOGIN });
    expect(await seePage(over, "Settings", "1 PIN again")).toContain("That took a while.");
    expect(await (await me.submit("/setup?show=login", { action: "pin", pin: PIN })).text()).toContain("Log in to Xplora");
  });

  it("log in to Xplora, again, and remove the login", async () => {
    const { me, html, go, account, xplora, clock } = await opened();
    await go(html, "Xplora login", "Login: none yet");
    const send = (password: string) => me.submit("/setup?show=again", { action: "login", account: EMAIL, password });
    expect(await seePage(await send("wrong"), "Settings", "Login: wrong password")).toContain(`value="${EMAIL}"`);
    const done = await seePage(await send(PASSWORD), "Settings", "Login: done, no assistant yet");
    expect([done.includes("You&#39;re logged in to Xplora"), linkTo(done, "Connect an assistant")]).toEqual([true, "/"]);
    const list = await go(done, "Settings", "2 List, after logging in");
    expect(list).toContain("p•••@example.com");
    expect(list).not.toContain(EMAIL);
    const which = await go(list, "Xplora login", "Login: which");
    await go(which, "Log in again", "Login: again");
    const remove = await go(which, "Remove it", "Login: remove");
    expect(linkTo(remove, "Keep it")).toBe("/setup");

    clock.now += 40 * 86_400_000;
    xplora.password = "changed";
    await account.request("devices");
    expect(await seePage(await me.open("/setup"), "Settings", "2 List, login refused")).toContain("Not accepted any more. Log in again.");
    await go(list, "Xplora login", "Login: refused");
    await seePage(await me.submit("/setup?show=remove", { action: "forget" }), "Settings", "2 List, after removing the login");
    expect(await account.loginInfo()).toBeNull();
  });

  it("say what stays on a watch when the login that would take it off is removed or replaced", async () => {
    const COMES_BACK = "will come back every week. Remove";
    for (const extra of [{}, LOCAL]) {
      const { browser, temporaries, xplora, clock } = site(undefined, extra);
      const until = clock.now + 60 * MIN;
      const me = browser();
      await me.submit("/setup", extra === LOCAL ? { "new-pin": PIN, again: PIN } : { action: "pin", pin: PIN });
      const log = async () => ((clock.now += MIN), me.submit("/setup?show=again", { action: "login", ...LOGIN }));
      const remove = async () => [await me.open("/setup?show=remove"), await me.submit("/setup?show=remove", { action: "forget" })] as const;
      await log();
      for (const res of await remove()) expect(await res.text()).not.toContain(COMES_BACK);

      await log();
      await temporaries.add("silentTime", "kid-1", { start: 960, end: 1020, weekRepeat: "0010000", description: "" }, until);
      const flow = extra === LOCAL ? "On your computer" : "Settings";
      expect(await seePage((await remove())[0], flow, "Login: remove, with school mode on")).toContain(`School mode ${COMES_BACK} it in the Xplora app.`);
      expect(await (await log()).text()).not.toContain(COMES_BACK);
      await temporaries.add("alarm", "kid-1", { name: "Alarm", occurMin: 1100, start: 1100, weekRepeat: "0010000" }, until);
      const [asked, removed] = await remove();
      await seePage(asked, flow, "Login: remove, with school mode and an alarm");
      const said = await seePage(removed, flow, "After removing the login, with school mode and an alarm");
      expect([said.includes("Login removed"), said.includes(`School mode and an alarm ${COMES_BACK} them in the Xplora app.`)]).toEqual([true, true]);

      xplora.kids.shift();
      expect(await seePage(await log(), flow, "Login: done, without one of the watches")).toContain(`This login doesn't have all your watches. School mode and an alarm ${COMES_BACK}`);
      xplora.failNext = (name) => (name === "deviceList" ? "drop" : undefined);
      expect(await seePage(await log(), flow, "Login: done, watches unknown")).toContain("If school mode or an alarm comes back next week, remove it in the Xplora app.");
      if (extra === LOCAL) continue;
      await remove();
      clock.now += MIN;
      const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
      await me.submit("/authorize", { tx, pin: PIN });
      const connected = await seePage(await me.submit("/authorize", { tx, account: EMAIL, password: PASSWORD }), "Connect", "3 Done, without one of the watches");
      expect(connected).toContain(COMES_BACK);
      // It would be gone before it's read
      expect(connected).not.toContain("http-equiv");
    }
  });

  it("still finish a login that's saved when the server restarts before it knows what stays on a watch", async () => {
    for (const gone of ["request", "list"] as const) {
      const { browser, account, temporaries } = site();
      await account.saveLogin(login());
      await temporaries.add("silentTime", "kid-1", { start: 960, end: 1020, weekRepeat: "0010000", description: "" }, Date.now() + 60 * MIN);
      await account.forgetLogin();
      const me = browser();
      const tx = hidden(await (await me.open(connectAt(CLAUDE))).text(), "tx");
      await me.submit("/authorize", { tx, pin: PIN });
      const restarted = () => Promise.reject(new Error("restarted"));
      if (gone === "request") account.request = restarted;
      else temporaries.list = restarted;
      const done = await seePage(await me.submit("/authorize", { tx, account: EMAIL, password: PASSWORD }), "Connect", `3 Done, restarted meanwhile (${gone})`);
      expect(done).toContain(`If school mode ${gone === "request" ? "" : "or an alarm "}comes back next week, remove it in the Xplora app.`);
      expect(done).toContain("Go back to Claude");
    }
  });

  it("change the time zone by city, and keep it when logging in again elsewhere", async () => {
    const { me, account, browser } = await opened();
    await me.submit("/setup", { action: "login", ...LOGIN });
    const list = await (await me.open("/setup")).text();
    expect(list).toMatch(/Helsinki, now \d\d:\d\d/);
    await seePage(await me.open(linkTo(list, "Time zone")), "Settings", "Time zone");
    expect(await seePage(await me.submit("/setup?show=time", { action: "time", city: "Atlantis" }), "Settings", "Time zone: unknown city")).toContain(`value="Atlantis"`);
    expect(await seePage(await me.submit("/setup?show=time", { action: "time", city: "lisbon" }), "Settings", "2 List, after the time zone")).toContain("Lisbon, now");
    const abroad = browser({ timezone: "Asia/Tokyo" });
    await abroad.submit("/setup", { action: "pin", pin: PIN });
    await abroad.submit("/setup", { action: "login", ...LOGIN });
    expect(await account.loginInfo()).toMatchObject({ timeZone: "Europe/Lisbon" });
  });

  it("take UTC when Cloudflare doesn't know where the person is", async () => {
    for (const timezone of [undefined, "Mars/Base"]) {
      const { browser, account } = site();
      const me = browser({ timezone: timezone ?? "" });
      await me.submit("/setup", { action: "pin", pin: PIN });
      await me.submit("/setup", { action: "login", ...LOGIN });
      expect(await account.loginInfo()).toMatchObject({ timeZone: "UTC" });
    }
  });

  it("disconnect one assistant, however often it was connected", async () => {
    const { me, html, go, oauth } = await opened();
    expect(linkTo(await go(html, "Assistants", "Assistants: none"), "Connect one")).toBe("/");
    await me.submit("/setup", { action: "login", ...LOGIN });
    const muse = "https://agent.meta.ai/api/hatch/oauth/callback";
    for (const address of [muse, CLAUDE, muse]) await me.submit("/authorize", { tx: hidden(await (await me.open(connectAt(address))).text(), "tx"), pin: PIN });
    expect(await seePage(await me.submit("/setup?show=again", { action: "login", ...LOGIN }), "Settings", "Login: done")).toContain("Where are the kids?");
    const list = await seePage(await me.open("/setup"), "Settings", "2 List");
    expect(list).toContain("<small>Muse, Claude</small>");
    const connected = await go(list, "Assistants", "Assistants");
    const question = await go(connected, "Muse", "Assistants: disconnect?");
    expect([question.includes("Disconnect Muse?"), linkTo(question, "Keep it")]).toEqual([true, "/setup?show=assistants"]);
    // Cloudflare's list can still have it, and the button can be pressed twice
    const { listUserGrants } = oauth;
    oauth.listUserGrants = ((before) => async () => ({ items: before }))([...oauth.grants]);
    for (const click of ["", ", pressed twice"]) {
      const after = await seePage(await me.submit("/setup?show=assistants", { action: "disconnect", app: hidden(question, "app") }), "Settings", `Assistants: disconnected${click}`);
      expect([after.includes("Claude"), after.includes("Muse")]).toEqual([true, false]);
    }
    expect(oauth.grants.map((g) => g.metadata.client)).toEqual(["Claude"]);
    expect(await (await me.open("/setup?show=disconnect&app=unknown")).text()).toContain("Who can see");
    oauth.listUserGrants = listUserGrants;
  });

  it("disconnect all of an assistant's connections, however many, and those from before it had this name", async () => {
    const { me, oauth } = await opened();
    // What it was called up to 0.3.1. More than one page of the list, which has 1,000.
    const old = Array.from({ length: 1200 }, (_, i) => ({ id: `old-${i}`, metadata: { client: "claude.ai" }, createdAt: 1, redirectUri: CLAUDE }));
    oauth.grants.push(...old, { id: "other", metadata: { client: "app.example" }, createdAt: 1, redirectUri: "https://app.example/back" }, { id: "new", metadata: { client: "Claude" }, createdAt: 1, redirectUri: CLAUDE });
    expect(await (await me.open("/setup")).text()).toContain("<small>Claude, app.example</small>");
    await me.submit("/setup?show=assistants", { action: "disconnect", app: "Claude" });
    expect(oauth.grants.map((g) => g.id)).toEqual(["other"]);
  });

  it("offer updates only while the copy lacks the update job", async () => {
    for (const off of [undefined, ""]) expect(linkTo((await opened({ UPDATES_OFF: off })).html, "Updates")).toBe("");
    const { html, go } = await opened({ UPDATES_OFF: "someone/my-copy#main" });
    const github = new URL(linkTo(await go(html, "Updates", "Updates"), "Open GitHub"));
    expect(github.pathname).toBe("/someone/my-copy/new/main");
    expect(github.searchParams.get("value")).toContain("scripts/merge-wrangler.mjs");
  });

  it("explain updates when the build couldn't tell the repository", async () => {
    const { html, go } = await opened({ UPDATES_OFF: "unknown" });
    expect(await go(html, "Updates", "Updates, by hand", { technical: true })).toContain("docs/update-xplora-mcp-app.yml");
  });
});

describe("on the owner's computer", () => {
  const FLOW = "On your computer";
  const setUp = async () => {
    const s = site(undefined, LOCAL);
    const me = s.browser();
    const chosen = await me.submit("/setup", { "new-pin": PIN, again: PIN });
    return { ...s, me, chosen };
  };

  it("has the owner choose a PIN first, twice the same", async () => {
    const { browser, env } = site(undefined, LOCAL);
    const me = browser();
    const start = await me.open("/");
    expect([start.status, start.headers.get("Location")]).toEqual([303, "/setup"]);
    const asked = await seePage(await me.open("/setup"), FLOW, "1 Choose a PIN");
    expect(asked.match(/<input [^>]*autocomplete="new-password"[^>]*>/g)).toHaveLength(2);
    expect(asked).toContain("not Xplora");
    for (const [step, pin, again, said] of [
      ["1 too short", "1234", "1234", "That&#39;s too short. Use at least 6 characters."],
      ["1 not the same", PIN, "135791", "Those two weren&#39;t the same. Try again."],
    ] as const) {
      const res = await me.submit("/setup", { "new-pin": pin, again });
      expect([res.status, res.headers.get("Set-Cookie")]).toEqual([400, null]);
      const html = await seePage(res, FLOW, step);
      expect(html).toContain(said);
      expect(html).toMatch(/id="new-pin"[^>]*aria-invalid/);
      expect(html).not.toContain(PIN);
    }
    const evil = await me.submit("/setup", { "new-pin": PIN, again: PIN }, { Origin: "https://evil.example" });
    expect([evil.status, evil.headers.get("Set-Cookie"), env.OWNER_PIN]).toEqual([400, null, undefined]);
    expect(await evil.text()).not.toMatch(/id="new-pin"[^>]*aria-invalid/);
  });

  it("asks for the Xplora login next, and nothing else", async () => {
    const { me, chosen, account } = await setUp();
    expect(chosen.status).toBe(303);
    // Without HTTPS here, Safari would drop a Secure cookie
    expect(chosen.headers.get("Set-Cookie")).toMatch(/^xplora_setup=\S+; HttpOnly; SameSite=Strict; Path=\/setup; Max-Age=900$/);
    const asked = await seePage(await me.open(chosen.headers.get("Location")!), FLOW, "2 Log in");
    expect(asked).toContain("only from this computer to Xplora");
    expect(linkTo(asked, "Back")).toBe("");
    const wrong = await seePage(await me.submit("/setup", { action: "login", account: EMAIL, password: "wrong" }), FLOW, "2 wrong password");
    expect(linkTo(wrong, "Back")).toBe("");
    const done = await seePage(await me.submit("/setup", { action: "login", ...LOGIN }), FLOW, "3 Done");
    expect(done).toContain("Where are the kids?");
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(await account.loginInfo()).toMatchObject({ timeZone: here });

    const list = await seePage(await me.open(linkTo(done, "Settings")), FLOW, "4 Settings");
    expect(["Xplora login", "Time zone", "Assistants", "Updates"].map((text) => linkTo(list, text))).toEqual(["/setup?show=login", "/setup?show=time", "", ""]);
    for (const path of ["/setup?show=assistants", "/setup?show=disconnect&app=Claude", "/setup?show=updates"]) expect(await (await me.open(path)).text()).toBe(list);
    expect(await (await me.submit("/setup", { action: "disconnect", app: "Claude" })).text()).toBe(list);
    expect(await seePage(await me.submit("/setup?show=remove", { action: "forget" }), FLOW, "2 Log in, after removing the login")).toContain("Login removed");
  });

  it("opens settings only for the PIN it kept, when two are chosen at once", async () => {
    const { browser, env } = site(undefined, LOCAL);
    const [first, second] = [browser(), browser()];
    const choose = (me: typeof first, pin: string, again = pin) => me.submit("/setup", { "new-pin": pin, again });
    const all = await Promise.all([choose(first, PIN), choose(second, "135791"), choose(browser(), PIN, "135791")]);
    expect(all.map((r) => [r.status, r.headers.has("Set-Cookie")])).toEqual([[303, true], [400, false], [400, false]]);
    expect(await seePage(all[1]!, FLOW, "1 there's a PIN already")).toContain("You already have a PIN. Enter the first one you chose.");
    expect(env.OWNER_PIN).toBe(PIN);
    expect(await (await first.open("/setup")).text()).toContain("Log in to Xplora");
    expect(await (await second.open("/setup")).text()).toContain("Enter your PIN");

    // A double click sends the same one twice, and the browser shows the second answer
    const twice = site(undefined, LOCAL).browser();
    for (const r of await Promise.all([choose(twice, PIN), choose(twice, PIN)])) expect(r.headers.has("Set-Cookie")).toBe(true);
  });

  it("asks for that PIN from then on, and says how to start over without it", async () => {
    const { browser } = await setUp();
    const me = browser();
    expect(await seePage(await me.open("/setup"), FLOW, "1 PIN")).toContain("Your PIN");
    // It can't be chosen again, nor tried out this way
    for (const pin of ["135791", PIN]) expect(await (await me.submit("/setup", { "new-pin": pin, again: pin })).text()).toContain("You already have a PIN. Enter the first one you chose.");
    const wrong = await seePage(await me.submit("/setup", { action: "pin", pin: "135791" }), FLOW, "1 wrong PIN");
    expect(wrong).toContain("npx -y xplora-mcp-app reset");
    expect(wrong).not.toContain("Cloudflare");
    expect(await (await me.submit("/setup", { action: "pin", pin: PIN })).text()).toContain("Log in to Xplora");
  });
});

describe("what's stored", () => {
  const stored = (jurisdiction: (where: string) => unknown) => {
    const anywhere = { jurisdiction, idFromName: (n: string) => n, get: (n: string) => `${n}, anywhere` };
    return () => vaultOf({ VAULT: anywhere } as unknown as Env) as unknown as string;
  };

  it("stays in the EU", () => {
    expect(stored((where) => ({ idFromName: (n: string) => n, get: (n: string) => `${n}, ${where}` }))()).toBe("owner, eu");
  });

  it("goes elsewhere only in the local runtime, never because Cloudflare refused", () => {
    const refuse = (message: string) => () => {
      throw new Error(message);
    };
    expect(stored(refuse("Jurisdiction restrictions are not implemented in workerd."))()).toBe("owner, anywhere");
    expect(stored(refuse("Jurisdictions aren't available on this plan."))).toThrow("this plan");
  });
});

it("moves plain HTTP to HTTPS before anything is answered", async () => {
  const ctx = {} as ExecutionContext;
  const res = await worker.fetch(new Request(`${ORIGIN.replace("https", "http")}/setup?a=1`) as never, site().env as never, ctx);
  expect([res.status, res.headers.get("Location")]).toEqual([308, `${ORIGIN}/setup?a=1`]);
});

describe("the login form", () => {
  const read = (account: string, password = "secret") => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ account, password })) f.set(k, v);
    return readLogin(f, "Europe/Helsinki");
  };

  it("takes an email, or a phone number however it's written", () => {
    expect(read(" me@example.com ")).toEqual({ email: "me@example.com", passwordMd5: "5ebe2294ecd0e0f08eab7690d2a6ee69", timeZone: "Europe/Helsinki" });
    for (const written of ["+358 40 123 4567", "+358401234567", "00358 40-1234567", "+358 (0)40 123 4567", "+358.40.123.4567"]) expect(read(written)).toMatchObject({ countryCode: "358", phone: "401234567" });
    expect([read("+1 (212) 555-0100"), read("+447700900123"), read("+886912345678")]).toMatchObject([{ countryCode: "1", phone: "2125550100" }, { countryCode: "44", phone: "7700900123" }, { countryCode: "886", phone: "912345678" }]);
  });

  it("says what's wrong, and with which field", () => {
    const code = { field: "account", message: expect.stringContaining("country's code") };
    expect([read("0401234567"), read("358401234567"), read("+358"), read("")]).toMatchObject([code, code, code, code]);
    expect([read("me.example.com"), read("me@example.com", "")]).toMatchObject([{ field: "account", message: expect.stringContaining("email") }, { field: "password" }]);
  });
});

it("finds a time zone by its city's old and new names, or its own", () => {
  const same = (name: string | undefined) => name && new Intl.DateTimeFormat("en", { timeZone: name }).resolvedOptions().timeZone;
  expect(["Helsinki", " new  york ", "Kolkata", "Kyiv", "Buenos Aires", "Europe/Helsinki", "Lisbon, Portugal"].map(timeZoneOf)).toEqual(["Europe/Helsinki", "America/New_York", "Asia/Kolkata", "Europe/Kyiv", "America/Argentina/Buenos_Aires", "Europe/Helsinki", "Europe/Lisbon"].map(same));
  expect(["", "Atlantis", "../x"].map(timeZoneOf)).toEqual([undefined, undefined, undefined]);
  expect(["kyiv", "Kiev", "nuuk"].map((city) => cityOf(timeZoneOf(city)!))).toEqual(["Kyiv", "Kyiv", "Nuuk"]);
});

describe("media links", () => {
  const sealer = new Sealer("a".repeat(64));
  const open = async (url: string, data: unknown) => handleMedia(new Request(url), sealer, async () => ({ ok: true, data, userId: "me" }));

  it("serve only files that are what they claim, never a page", async () => {
    const link = await mediaLink(sealer, ORIGIN, "kid-1", "m1", "photo");
    expect((await open(link, Buffer.from("ffd8ffe0", "hex").toString("base64"))).headers.get("Content-Type")).toBe("image/jpeg");
    expect((await open(link, Buffer.from("<script>alert(1)</script>").toString("base64"))).status).toBe(404);
    expect(mediaType("")).toBeNull();
  });

  it("stop working after ten minutes", async () => {
    const old = `${ORIGIN}/media/${await sealer.seal("media", { uid: "kid-1", msgId: "m1", kind: "photo", until: Date.now() - 1 })}`;
    expect((await open(old, "")).status).toBe(410);
  });

  it("say to try again when Xplora didn't answer", async () => {
    const res = await handleMedia(new Request(await mediaLink(sealer, ORIGIN, "kid-1", "m1", "voice")), sealer, async () => ({ ok: false, message: "Xplora didn't give a readable answer.", maybeDone: true }));
    expect([res.status, await res.text()]).toEqual([502, "Xplora didn't give a readable answer. Try again in a few minutes."]);
  });

  it("can't be made from another sealed value", async () => {
    const other = `${ORIGIN}/media/${await sealer.seal("setup-session", { uid: "kid-1", msgId: "m1", kind: "photo", until: Date.now() + 1000 })}`;
    expect((await open(other, "")).status).toBe(404);
  });
});
