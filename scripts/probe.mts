/**
 * Tries Xplora's API with the owner's account.
 *
 *   npm run probe            does signing in work, and does the phone stay signed in
 *   npm run probe -- app     the same with the phone app's key
 *   npm run probe -- tools   how Xplora answers everything the server's tools ask, and mistakes;
 *                            what the emulator in test/ is built from. Asks before anything a
 *                            watch would notice.
 *   npm run probe -- more    the same for safe zones, alarms, steps, stickers, read marks and
 *                            who called whom
 *   npm run probe -- again LAT,LNG "ADDRESS"
 *                            what was refused in "more", in other ways. The place is where the
 *                            safe zone test goes; it isn't in the report.
 *
 * Logs in once (never retried), makes a handful of reads, and prints counts,
 * types and ages only: no names, messages, coordinates, numbers or tokens.
 * Nothing is marked read. The same summary goes to probe-report.json, or
 * probe-tools-report.json for "tools", and so on.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { count, epochMs, outcome, survey, type Reply } from "./survey.mts";

// Xplora's own client keys, as published by the community clients. They identify the app, not a person.
const CLIENTS = {
  web: { key: "63fa1d10289711ea80b5992f808043b2", secret: "27ed7670379511eab4a0f367f8eb1312", type: "WEB" },
  app: { key: "98fa41bc50c84e2f833e3997aedfe1cf", secret: "6d129c656ef64bf0becd3a370bbe068d", type: "APP" },
} as const;

const ENDPOINT = process.env.XPLORA_PROBE_ENDPOINT ?? "https://api.prod.myxplora.com/api/";
if (!["https://api.prod.myxplora.com", "http://localhost", "http://127.0.0.1"].includes(new URL(ENDPOINT).origin.replace(/:\d+$/, ""))) {
  throw new Error("XPLORA_PROBE_ENDPOINT may only point at this computer");
}

const mode: string = process.argv[2] ?? "web";
if (!["web", "app", "tools", "more", "again"].includes(mode)) throw new Error("Usage: npm run probe -- [web|app|tools|more|again]");
const [, lat, lng] = /^(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)$/.exec(process.argv[3] ?? "") ?? [];
if (mode === "again" && !(lat && lng)) throw new Error('Usage: npm run probe -- again 12.345,67.890 "Street 1, Town"');
const which = mode === "app" ? "app" : "web";
const client = CLIENTS[which];
const SURVEY = ["tools", "more", "again"].includes(mode);
const REPORT = SURVEY ? `probe-${mode}-report.json` : "probe-report.json";

const report: Record<string, unknown> = { at: new Date().toISOString(), client: which };
let requests = 0;

async function gql(auth: string, operationName: string, query: string, variables: Record<string, unknown> = {}): Promise<Reply> {
  requests += 1;
  const now = new Date();
  const res = await fetch(ENDPOINT, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "content-type": "application/json",
      "h-backdoor-authorization": auth,
      "h-date": now.toUTCString(),
      "h-tid": String(Math.floor(now.getTime() / 1000)),
      "accept-language": "en-GB",
    },
    body: JSON.stringify({ operationName, query, variables }),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: Record<string, any> | null; errors?: { code?: string }[] };
  const errors = body.errors ?? [];
  return { status: res.status, data: body.data ?? {}, codes: errors.map((e) => e.code ?? "no code"), errors, headers: [...res.headers.keys()], ms: Date.now() - now.getTime() };
}

const minutesAgo = (v: unknown) => {
  const t = epochMs(v);
  return t === null ? null : Math.round((Date.now() - t) / 60_000);
};

function show(label: string, value: unknown): void {
  report[label] = value;
  console.log(`  ${label}: ${typeof value === "object" ? JSON.stringify(value) : value}`);
}

function hidden(prompt: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error("Run this in a terminal of its own, so the password can be typed hidden.");
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let typed = "";
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === "\u0003") process.exit(130);
        if (c === "\r" || c === "\n") {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          return resolve(typed);
        }
        if (c === "\u007f") typed = typed.slice(0, -1);
        else typed += c;
      }
    };
    stdin.on("data", onData);
  });
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return answer;
}

const DEVICES = `query deviceList { deviceList {
  id guardianType onlineStatus osName battery batteryTm unreadChatMessageCount
  stepsInfo { todaysSteps } user { id name }
  location { tm lat lng rad locateType addr isInSafeZone safeZoneLabel battery isCharging step }
} }`;
const CHAT_FIELDS = "list { id type create sender { id } receiver { id } data }";

async function main(): Promise<void> {
  console.log(`Xplora probe, signing in as the ${which} client. Prints counts and types only.\n`);
  const login = await ask("Xplora email, or phone as +358 401234567: ");
  const phone = /^\+(\d+)\s+(\d+)$/.exec(login);
  const open = `Open ${client.key}:${client.secret}`;

  console.log("\n1. Is the app key accepted? (no password sent)");
  const key = await gql(
    open,
    "CheckEmailOrPhoneExist",
    `query CheckEmailOrPhoneExist($type: UserContactType!, $email: String, $countryCode: String, $phoneNumber: String) {
      checkEmailOrPhoneExist(type: $type, email: $email, countryCode: $countryCode, phoneNumber: $phoneNumber) }`,
    { type: phone ? "PHONE" : "EMAIL", email: phone ? "" : login, countryCode: phone?.[1] ?? "", phoneNumber: phone?.[2] ?? "" },
  );
  show("app key", key.codes.length ? outcome(key) : "accepted");
  show("account found", key.data.checkEmailOrPhoneExist ?? "no answer");
  if (key.codes.includes("E000004")) throw new Error(`The ${which} key is refused. Nothing else was tried.`);

  const password = await hidden("\nXplora password (hidden): ");
  console.log("\n2. Sign in, once");
  const signIn = await gql(
    open,
    "signInWithEmailOrPhone",
    `mutation signInWithEmailOrPhone($countryPhoneNumber: String, $phoneNumber: String, $password: String!, $emailAddress: String, $client: ClientType!, $userLang: String!, $timeZone: String!) {
      signInWithEmailOrPhone(countryPhoneNumber: $countryPhoneNumber, phoneNumber: $phoneNumber, password: $password, emailAddress: $emailAddress, client: $client, userLang: $userLang, timeZone: $timeZone) {
        id token refreshToken issueDate expireDate valid user { id } w360 { token secret } } }`,
    {
      countryPhoneNumber: phone?.[1] ?? null,
      phoneNumber: phone?.[2] ?? null,
      emailAddress: phone ? null : login,
      password: createHash("md5").update(password).digest("hex"),
      client: client.type,
      userLang: "en-GB",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  );
  const session = signIn.data.signInWithEmailOrPhone;
  if (!session?.token) {
    show("sign-in", outcome(signIn));
    throw new Error("Not signed in. Don't run this again right away: a blocked account gets the same answer as a wrong password.");
  }
  const expires = epochMs(session.expireDate);
  show("sign-in", "ok");
  show("token lasts, days", expires === null ? "not stated" : Math.round((expires - Date.now()) / 8_640_000) / 10);
  show("refresh token", Boolean(session.refreshToken));
  const me: string = session.user?.id;

  console.log("\n3. Watches");
  const signatures: [string, string][] = [["token + app secret", `Bearer ${session.token}:${client.secret}`]];
  if (session.w360?.secret) signatures.push(["token + w360 secret", `Bearer ${session.token}:${session.w360.secret}`]);
  if (session.w360?.token && session.w360.secret) signatures.push(["w360 pair", `Bearer ${session.w360.token}:${session.w360.secret}`]);
  let auth = "";
  let devices: Reply | null = null;
  for (const [name, header] of signatures) {
    devices = await gql(header, "deviceList", DEVICES);
    if (devices.codes.includes("E000004")) continue;
    auth = header;
    show("requests signed with", name);
    break;
  }
  if (!auth || !devices) throw new Error("Signed in, but every way of signing a request was refused.");
  if (devices.codes.length) show("deviceList", outcome(devices));

  const watches: any[] = devices.data.deviceList ?? [];
  const children = new Set(watches.map((w) => w.user?.id ?? w.id));
  const locations = () =>
    watches.map((w, i) => ({
      watch: i + 1,
      role: w.guardianType ?? "none",
      online: w.onlineStatus ?? null,
      hasPosition: w.location?.lat != null,
      positionFrom: w.location?.locateType ?? null,
      positionAgeMin: minutesAgo(w.location?.tm),
      accuracyM: w.location?.rad ?? null,
      hasAddress: Boolean(w.location?.addr),
      hasSteps: w.stepsInfo?.todaysSteps != null,
      unread: w.unreadChatMessageCount ?? null,
    }));
  if (SURVEY) {
    return survey(
      {
      gql,
      auth,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      now: Date.now,
      wait: (ms) => sleep(Number(process.env.XPLORA_PROBE_WAIT_MS ?? ms)),
      yes: async (question) => /^y/i.test(await ask(question)),
      done: (instruction) => ask(instruction),
      record: (label, short, value) => {
        report[label] = value;
        console.log(`  ${label}: ${short}`);
      },
      heading: (text) => console.log(`\n${text}`),
      saveSchema: (schema) => writeFileSync("xplora-schema.json", `${JSON.stringify(schema, null, 1)}\n`),
      },
      mode === "again" ? { lat: lat!, lng: lng!, address: process.argv[4] ?? "" } : mode === "more" ? "more" : "tools",
    );
  }
  show("watches", locations());

  console.log("\n4. Messages and notifications");
  const who = (id: unknown) => (id === me ? "me" : children.has(id as string) ? "child" : "someone else");
  for (const [i, w] of watches.entries()) {
    const uid = w.user?.id ?? w.id;
    const chats = await gql(
      auth,
      "Chats",
      `query Chats($uid: String!, $offset: Int, $limit: Int, $msgId: String) { chatsNew(uid: $uid, offset: $offset, limit: $limit, msgId: $msgId) { remainingMsgs ${CHAT_FIELDS} } }`,
      { uid, offset: 0, limit: 50, msgId: "" },
    );
    const list: any[] = chats.data.chatsNew?.list ?? [];
    show(`watch ${i + 1} chats`, chats.codes.length ? outcome(chats) : { types: count(list.map((c) => c.type)), between: count(list.map((c) => `${who(c.sender?.id)} to ${who(c.receiver?.id)}`)) });
  }
  const feed = await gql(
    auth,
    "notifications",
    `query notifications($uid: String, $msgId: String, $offset: Int, $limit: Int) { notifications(uid: $uid, msgId: $msgId, offset: $offset, limit: $limit) { ${CHAT_FIELDS} } }`,
    { uid: "", msgId: "", offset: 0, limit: 50 },
  );
  const entries: any[] = feed.data.notifications?.list ?? [];
  show("notifications", feed.codes.length ? outcome(feed) : { types: count(entries.map((e) => e.type)), newestAgeMin: minutesAgo(entries[0]?.create) });

  if (watches.length && /^y/i.test(await ask("\n5. Ask the watches for a fresh position now? It wakes them once. (y/N) "))) {
    for (const w of watches) await gql(auth, "askWatchLocate", "query askWatchLocate($uid: String!) { askWatchLocate(uid: $uid) }", { uid: w.user?.id ?? w.id });
    console.log("  Waiting 40 seconds...");
    await sleep(Number(process.env.XPLORA_PROBE_WAIT_MS ?? 40_000));
    const again = await gql(auth, "deviceList", DEVICES);
    const before = watches.map((w) => epochMs(w.location?.tm) ?? 0);
    show("fresh position", (again.data.deviceList ?? []).map((w: any, i: number) => ({ watch: i + 1, newer: (epochMs(w.location?.tm) ?? 0) > (before[i] ?? 0), positionAgeMin: minutesAgo(w.location?.tm) })));
  }

  console.log("\n6. Does your phone stay signed in?");
  console.log("  Close the Xplora app on your iPhone fully, open it again and look at the map. Wait about two minutes.");
  show("phone was signed out", await ask("  Did the app sign you out? (y/n) "));
  const alive = await gql(auth, "deviceList", DEVICES);
  show("this session after the app was opened", alive.codes.length ? outcome(alive) : "still works");
}

try {
  await main();
} catch (err) {
  report["stopped"] = err instanceof Error ? err.message : String(err);
  console.error(`\nStopped: ${report["stopped"]}`);
  process.exitCode = 1;
}
report["requests"] = requests;
writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
console.log(`\n${requests} requests in all. Saved to ${REPORT}: no names, messages, positions or tokens in it.`);
