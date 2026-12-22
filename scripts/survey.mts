/**
 * Asks everything the server's tools ask, and makes mistakes on purpose, and
 * describes the answers without their values. The probe runs it against the
 * real Xplora; a test runs it against the emulator and expects the same.
 */
import { operation, type OperationName } from "../src/xplora/operations.ts";
import { localDay, noon } from "../src/time.ts";

export interface Reply {
  status: number;
  data: Record<string, any>;
  codes: string[];
  errors: any[];
  headers: string[];
  ms: number;
}

export interface Io {
  gql: (auth: string, operationName: string, query: string, variables?: Record<string, unknown>) => Promise<Reply>;
  /** The signed-in authorization header */
  auth: string;
  timeZone: string;
  now: () => number;
  wait: (ms: number) => Promise<unknown>;
  /** Asked before anything a watch or a child would notice */
  yes: (question: string) => Promise<boolean>;
  /** Waits until the owner has done something, such as ringing a watch */
  done: (instruction: string, what: "rang the watch" | "was rung by the child") => Promise<unknown>;
  /** A short word for the screen, and the rest for the report */
  record: (label: string, short: string, value: unknown) => void;
  heading: (text: string) => void;
  saveSchema: (schema: unknown) => void;
}

/** Where the owner wants the safe zone test: never recorded */
export interface Place {
  lat: string;
  lng: string;
  address: string;
}

export const outcome = (r: Reply) => (r.codes.length ? `refused (${r.codes.join(", ")})` : `HTTP ${r.status}`);

export function count(values: unknown[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[String(v)] = (out[String(v)] ?? 0) + 1;
  return out;
}

/** Epoch seconds or milliseconds, or a date string, in ms. */
export function epochMs(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n < 1e11 ? n * 1000 : n;
  const d = Date.parse(String(v));
  return Number.isNaN(d) ? null : d;
}

/** Fields that hold Xplora's own constants: their values are safe to print, and the emulator needs them. */
const CONSTANTS = new Set(["type", "status", "locateType", "guardianType", "onlineStatus", "readFlag", "call_type", "call_mode", "call_mode_detail", "delete_flag", "isInSafeZone", "isCharging"]);

/** What kind of value it is, never the value. */
function kind(v: unknown): string {
  if (Array.isArray(v)) return v.length ? "list" : "empty list";
  if (typeof v !== "string") return v === null ? "null" : typeof v;
  if (!v) return "empty text";
  if (/^[01]{7}$/.test(v)) return "seven 0/1";
  if (/^\s*[[{]/.test(v)) return "JSON as text";
  return Number.isFinite(Number(v)) ? "number as text" : "text";
}

/** Every field in a list of answers, with each kind of value it takes and how often it's missing. */
function shape(values: any[]): Record<string, string> {
  const seen = new Map<string, Map<string, number>>();
  const add = (path: string, what: string) => {
    const kinds = seen.get(path) ?? new Map<string, number>();
    seen.set(path, kinds.set(what, (kinds.get(what) ?? 0) + 1));
  };
  const walk = (v: any, path: string) => {
    for (const [key, x] of Object.entries(v)) {
      const at = path + (/^[A-Za-z_]\w{0,40}$/.test(key) ? key : "(odd key)");
      if (x && typeof x === "object" && !Array.isArray(x)) walk(x, `${at}.`);
      else if (CONSTANTS.has(key) && /^(true|false|\d{1,3}|[A-Z][A-Z0-9_]{0,30})$/.test(String(x))) add(at, `${typeof x} ${x}`);
      else if (key === "emoticon_id" && x) add(at, String(x).replace(/\d/g, "9").replace(/[a-z]/gi, "M"));
      // How the step counts write a day, month or hour
      else if (key === "key" && /^[\d\s:./T-]{1,25}$/.test(String(x))) add(at, `${typeof x} like ${String(x).replace(/\d/g, "9")}`);
      else add(at, kind(x));
      if (Array.isArray(x) && x[0] && typeof x[0] === "object") for (const item of x) walk(item, `${at}[].`);
    }
  };
  for (const v of values) if (v && typeof v === "object") walk(v, "");
  return Object.fromEntries([...seen].map(([path, kinds]) => [path, [...kinds].map(([k, n]) => `${k} ×${n}`).join(", ")]));
}

const order = (times: unknown[]) => {
  const t = times.map((x) => epochMs(x) ?? 0);
  if (t.length < 2) return "too few to tell";
  if (t.every((x, i) => !i || x <= t[i - 1]!)) return "newest first";
  return t.every((x, i) => !i || x >= t[i - 1]!) ? "oldest first" : "mixed";
};
const payload = (entry: any) => {
  if (typeof entry.data !== "string") return entry.data ?? {};
  try {
    return JSON.parse(entry.data);
  } catch {
    return { "(plain text)": entry.data };
  }
};

export async function survey({ gql, auth, timeZone: tz, now, wait, yes, done, record, heading, saveSchema }: Io, part: "tools" | "more" | Place = "tools"): Promise<void> {
  const show = (label: string, value: unknown) => record(label, typeof value === "object" ? JSON.stringify(value) : String(value), value);

  /** One of the server's own requests, and the shape of its answer. */
  async function read(label: string, name: OperationName, variables: Record<string, unknown>): Promise<any> {
    const { name: operationName, field, query } = operation(name);
    const reply = await gql(auth, operationName, query, variables);
    const answer = reply.data[field];
    const about = { ms: reply.ms, status: reply.status, ...(reply.codes.length && { codes: reply.codes }) };
    if (typeof answer === "string" && answer.length > 40) {
      const startsWith = Buffer.from(answer.slice(0, 16), "base64").toString("hex");
      record(label, "ok", { ...about, kilobytes: Math.round((answer.length * 3) / 4 / 1024), startsWith });
      return answer;
    }
    const list: any[] | undefined = Array.isArray(answer) ? answer : (answer?.list ?? answer?.contacts);
    const short = reply.codes.length ? outcome(reply) : list ? `ok, ${list.length}` : `ok, ${kind(answer)}`;
    record(label, short, { ...about, answer: answer && typeof answer === "object" ? shape(Array.isArray(answer) ? [] : [Object.fromEntries(Object.entries(answer).filter(([, v]) => !Array.isArray(v)))]) : kind(answer), ...(list && { count: list.length, items: shape(list) }) });
    return answer;
  }

  /** Entries with their payloads apart by type: each type's differs. */
  function byType(label: string, entries: any[]): void {
    const types = [...new Set(entries.map((e) => String(e.type)))];
    record(`${label} by type`, types.join(", ") || "none", {
      order: order(entries.map((e) => e.create)),
      ...Object.fromEntries(types.map((t) => [t, { payloadIs: count(entries.filter((e) => e.type === t).map((e) => kind(e.data))), fields: shape(entries.filter((e) => e.type === t).map(payload)) }])),
    });
  }

  const TYPE = "kind name ofType { kind name ofType { kind name ofType { kind name } } }";
  const SCHEMA = `query IntrospectionQuery { __schema { queryType { name } mutationType { name } subscriptionType { name } types {
    kind name
    fields(includeDeprecated: true) { name isDeprecated args { name defaultValue type { ${TYPE} } } type { ${TYPE} } }
    inputFields { name defaultValue type { ${TYPE} } }
    enumValues(includeDeprecated: true) { name }
  } } }`;

  /** Everything the API offers, in GraphQL's own way of asking. About the API only, so nothing personal is in it. */
  async function catalog(): Promise<void> {
    const reply = await gql(auth, "IntrospectionQuery", SCHEMA);
    const schema = reply.data.__schema;
    if (!schema) return record("full list from Xplora", `not given: ${outcome(reply)}`, { status: reply.status, codes: reply.codes, messages: reply.errors.map((e) => String(e.message).slice(0, 160)) });
    saveSchema(schema);
    const fields = (type?: { name: string } | null) => schema.types.find((t: any) => t.name === type?.name)?.fields?.length ?? 0;
    show("full list from Xplora", { queries: fields(schema.queryType), mutations: fields(schema.mutationType), subscriptions: fields(schema.subscriptionType), savedTo: "xplora-schema.json" });
  }

  /** Mistakes on purpose, all reads with made-up ids: how Xplora says no. */
  async function mistakes(uid: string): Promise<void> {
    heading("5. How Xplora answers mistakes");
    const token = auth.slice(auth.indexOf(" ") + 1, auth.lastIndexOf(":"));
    const chats = operation("chats");
    const cases: [string, string, string, string, Record<string, unknown>][] = [
      ["made-up token", auth.replace(token, "0".repeat(32)), "deviceList", operation("devices").query, {}],
      ["no authorization", "", "deviceList", operation("devices").query, {}],
      ["unknown child", auth, "SafeZones", operation("safeZones").query, { uid: "not-a-child" }],
      ["unknown child's chats", auth, chats.name, chats.query, { uid: "not-a-child", offset: 0, limit: 5, msgId: "" }],
      ["unknown message", auth, "FetchChatImage", operation("image").query, { uid, msgId: "not-a-message" }],
      ["chats past the end", auth, chats.name, chats.query, { uid, offset: 4000, limit: 5, msgId: "" }],
      ["history from before it's kept", auth, "LocHistory", operation("history").query, { uid, date: Math.floor(now() / 1000) - 30 * 86_400, tz: "Europe/Helsinki", limit: 5 }],
      ["missing variable", auth, "SafeZones", operation("safeZones").query, {}],
      ["wrong kind of variable", auth, "LocHistory", operation("history").query, { uid, date: "yesterday", tz: null, limit: 5 }],
      ["unknown field", auth, "deviceList", "query deviceList { deviceList { id notAField } }", {}],
    ];
    for (const [label, header, name, query, variables] of cases) {
      const reply = await gql(header, name, query, variables);
      const said = (text: unknown) => (typeof text === "string" ? text.replaceAll(uid, "(child)").replaceAll(token, "(token)").slice(0, 160) : kind(text));
      const field = Object.values(reply.data)[0] as any;
      record(label, reply.codes.length ? outcome(reply) : "answered", {
        status: reply.status,
        ms: reply.ms,
        errors: reply.errors.map((e) => ({ code: e.code ?? null, message: said(e.message), fields: shape([e]) })),
        data: Object.keys(reply.data).length ? { [Object.keys(reply.data)[0]!]: Array.isArray(field) || Array.isArray(field?.list) ? `list of ${(field.list ?? field).length}` : kind(field) } : "none",
      });
    }
  }

  /** What a watch or a child would notice: each only after a yes. */
  async function changes(device: any): Promise<void> {
    const uid = device.user?.id ?? device.id;
    const child = device.user?.name ?? "the first child";
    heading(`6. Sending and changing, on ${child}'s watch only. Each is optional.`);
    if (await yes("  Ask for a fresh position, and time how long it takes? (y/N) ")) {
      const before = epochMs(device.location?.tm) ?? 0;
      await read("ask for a position", "askLocation", { uid });
      let newer = false;
      let seconds = 0;
      while (!newer && seconds < 60) {
        await wait(5_000);
        seconds += 5;
        const again = await gql(auth, "deviceList", operation("devices").query);
        newer = (again.data.deviceList ?? []).some((d: any) => (d.user?.id ?? d.id) === uid && (epochMs(d.location?.tm) ?? 0) > before);
      }
      show("fresh position after, seconds", newer ? seconds : "not within 60");
    }
    if (await yes("  Add a silent time for 03:00-03:01 on Sundays, change it, switch it off and remove it? (y/N) ")) {
      const list = async (label: string): Promise<any[]> => (await read(label, "silentTimes", { uid })) ?? [];
      const known = new Set((await list("silent times before")).map((s) => s.id));
      await read("add a silent time", "addSilentTime", { uid, start: 180, end: 181, weekRepeat: "1000000", description: "" });
      const added = (await list("silent times after adding")).filter((s) => !known.has(s.id));
      if (added.length !== 1) show("silent time test", `stopped: ${added.length} new ones found. Look in the Xplora app for one at 03:00 on Sundays and remove it.`);
      else {
        const { id } = added[0];
        const state = async (label: string) => {
          const now = (await gql(auth, "SlientTimes", operation("silentTimes").query, { uid })).data.silentTimes?.find((s: any) => s.id === id);
          show(label, now ? { start: now.start, end: now.end, weekRepeat: now.weekRepeat, status: now.status } : "gone");
          return now;
        };
        await state("as added");
        // Only one field: whether Xplora keeps the others is what the server needs to know
        await read("change only its end", "changeSilentTime", { silentId: id, end: 182 });
        await state("after changing only its end");
        await read("switch it off", "switchSilentTime", { silentId: id, status: "DISABLE" });
        await state("after switching it off");
        await read("remove it", "removeSilentTime", { silentId: id });
        if (await state("after removing it")) heading("It's still there: remove the one at 03:00 on Sundays in the Xplora app.");
      }
    }
    if (await yes(`  Send the message "Hello from the family assistant test" to ${child}? (y/N) `)) {
      await read("send a message", "sendText", { uid, text: "Hello from the family assistant test" });
      const chats = await gql(auth, "Chats", operation("chats").query, { uid, offset: 0, limit: 3, msgId: "" });
      byType("newest chats after sending", chats.data.chatsNew?.list ?? []);
    }
  }

  async function tools(): Promise<void> {
    heading("4. What the server's tools read");
    const yesterday = localDay(noon(localDay(now(), tz), tz) - 86_400_000, tz);
    const devices: any[] = (await read("devices", "devices", {})) ?? [];
    if (!devices.length) throw new Error("This account has no watches, or the list was refused.");
    const unread = (list: any[]) => list.map((d) => d.unreadChatMessageCount);

    const feed = await read("notifications", "notifications", { uid: "", msgId: "", offset: 0, limit: 50 });
    const events: any[] = feed?.list ?? [];
    byType("notifications", events);
    // Which of these mean "missed" is a guess until it's seen beside real calls
    const calls = events.filter((e) => e.type === "CALL_LOG").map(payload);
    show("calls by type/mode/detail", count(calls.map((c) => `${c.call_type}/${c.call_mode}/${c.call_mode_detail} ${Number(c.duration) > 0 ? "talked" : "no talk"}`)));

    const opened = new Set<string>();
    for (const [i, d] of devices.entries()) {
      const uid = d.user?.id ?? d.id;
      const at = `watch ${i + 1}`;
      const today = await read(`${at} history today`, "history", { uid, date: null, tz, limit: 500 });
      show(`${at} history order`, order((today?.list ?? []).map((p: any) => p.tm)));
      const past = await read(`${at} history yesterday`, "history", { uid, date: Math.floor(noon(yesterday, tz) / 1000), tz, limit: 500 });
      show(`${at} history yesterday, all from that day`, (past?.list ?? []).every((p: any) => localDay(epochMs(p.tm) ?? 0, tz) === yesterday));
      for (const name of ["safeZones", "silentTimes", "alarms", "contacts"] as const) await read(`${at} ${name}`, name, { uid });
      const chats: any[] = (await read(`${at} chats`, "chats", { uid, offset: 0, limit: 50, msgId: "" }))?.list ?? [];
      byType(`${at} chats`, chats);
      if (chats.length > 2) {
        const page = (await gql(auth, "Chats", operation("chats").query, { uid, offset: 1, limit: 2, msgId: "" })).data.chatsNew?.list ?? [];
        show(`${at} chats, 2 after skipping 1`, page.length === 2 && page[0].msgId === chats[1].msgId && page[1].msgId === chats[2].msgId ? "the second and third" : `something else (${page.length})`);
      }
      const media = { IMAGE: ["image"], VOICE: ["voice"], MP3: ["mp3"], SHORT_VIDEO: ["videoCover", "video"] } as const;
      for (const [type, names] of Object.entries(media)) {
        const message = chats.find((m) => m.type === type);
        if (!message || opened.has(type)) continue;
        opened.add(type);
        for (const name of names) await read(name, name, { uid, msgId: message.msgId });
      }
    }
    const after = await gql(auth, "deviceList", operation("devices").query);
    show("reading left the unread counts alone", JSON.stringify(unread(devices)) === JSON.stringify(unread(after.data.deviceList ?? [])));
    record("answer headers", "noted", after.headers);

    await catalog();
    await mistakes(devices[0].user?.id ?? devices[0].id);
    await changes(devices[0]);
  }

  type Watch = { uid: string; child: string; at: string; device: any };

  /** Adds something, changes it step by step, removes it, and looks after each. False when it couldn't be added. */
  async function lifecycle(w: Watch, what: string, find: string, names: { list: OperationName; add: OperationName; change: OperationName; remove: OperationName }, id: string, added: Record<string, unknown>, steps: [string, Record<string, unknown>][], fields: string[]): Promise<boolean> {
    const all = async (): Promise<any[]> => (await gql(auth, operation(names.list).name, operation(names.list).query, { uid: w.uid })).data[operation(names.list).field] ?? [];
    const known = new Set((await all()).map((x) => x.id));
    await read(`${w.at} add ${what}`, names.add, { uid: w.uid, ...added });
    const mine = (await all()).filter((x) => !known.has(x.id));
    if (mine.length !== 1) {
      show(`${w.at} ${what} test`, mine.length ? `stopped: ${mine.length} new ones found. Look in the Xplora app for ${find} and remove it.` : "nothing was added");
      return false;
    }
    const given: Record<string, unknown> = { ...added };
    const PLACE = ["lat", "lng", "address"];
    const told = (field: string, v: unknown) => (!PLACE.includes(field) ? (v ?? null) : v === given[field] ? "as given" : Number(v) === Number(given[field]) ? `as given, but ${kind(v)}` : `not as given, ${kind(v)}`);
    const state = async (label: string) => {
      const x = (await all()).find((y) => y.id === mine[0].id);
      // Made up here, except the place
      show(`${w.at} ${what} ${label}`, x ? Object.fromEntries(fields.map((f) => [f, told(f, x[f])])) : "gone");
      return x;
    };
    await state("as added");
    for (const [label, change] of steps) {
      await read(`${w.at} ${what}: ${label}`, names.change, { [id]: mine[0].id, ...change });
      Object.assign(given, change);
      await state(`after: ${label}`);
    }
    await read(`${w.at} remove ${what}`, names.remove, { [id]: mine[0].id });
    if (await state("after removing it")) heading(`It's still there: remove ${find} in the Xplora app.`);
    return true;
  }

  async function watchList(): Promise<Watch[]> {
    const devices: any[] = (await gql(auth, "deviceList", operation("devices").query)).data.deviceList ?? [];
    if (!devices.length) throw new Error("This account has no watches, or the list was refused.");
    return devices.map((device, i) => ({ uid: device.user?.id ?? device.id, child: device.user?.name ?? `watch ${i + 1}`, at: `watch ${i + 1}`, device }));
  }

  const ZONE = { list: "safeZones", add: "addSafeZone", change: "changeSafeZone", remove: "removeSafeZone" } as const;
  const ZONE_FIELDS = ["name", "lat", "lng", "rad", "address"];
  const ALARM = { list: "alarms", add: "addAlarm", change: "changeAlarm", remove: "removeAlarm" } as const;
  const ALARM_FIELDS = ["name", "occurMin", "start", "weekRepeat", "status"];

  async function callTest(w: Watch, label: string, instruction: string, what: "rang the watch" | "was rung by the child"): Promise<void> {
    const calls = async (): Promise<any[]> => ((await gql(auth, "notifications", operation("notifications").query, { uid: "", msgId: "", offset: 0, limit: 20 })).data.notifications?.list ?? []).filter((e: any) => e.type === "CALL_LOG");
    const known = new Set((await calls()).map((c) => c.id));
    await done(instruction, what);
    let fresh: any[] = [];
    for (let i = 0; i < 9 && !fresh.length; i++) {
      await wait(10_000);
      fresh = (await calls()).filter((c) => !known.has(c.id));
    }
    const said = fresh.map((c) => {
      const p = payload(c);
      return `${p.call_type}/${p.call_mode}/${p.call_mode_detail} ${Number(p.duration) > 0 ? "talked" : "no talk"}, ${c.sender?.id === w.uid ? "from the child" : c.receiver?.id === w.uid ? "to the child" : "neither is the child"}`;
    });
    show(label, said.length ? said : "no new call listed within 90 seconds");
  }

  /** What 0.3 adds, without the questions already answered. */
  async function more(): Promise<void> {
    heading("4. Reading what's new");
    const watches = await watchList();
    const groups: any[] = (await read("safe zone groups", "zoneGroups", {})) ?? [];
    const today = localDay(now(), tz);
    const back = (days: number) => Math.floor((noon(today, tz) - days * 86_400_000) / 1000);
    for (const w of watches) {
      const seen: Record<string, any> = {};
      for (const [label, days] of [["today", 0], ["yesterday", 1], ["a week ago", 7], ["40 days ago", 40]] as const) seen[label] = await read(`${w.at} steps ${label}`, "steps", { uid: w.uid, tz, date: back(days) });
      const total = (items: any[] | undefined) => (items ?? []).reduce((sum, x) => sum + Number(x.step ?? 0), 0);
      show(`${w.at} steps, how the parts relate`, {
        "today's day is the watch's count": seen["today"]?.day === w.device.stepsInfo?.todaysSteps,
        "the hours add up to the day": total(seen["yesterday"]?.timeSteps) === seen["yesterday"]?.day,
        "a week ago differs from yesterday": seen["a week ago"]?.day !== seen["yesterday"]?.day,
        "the asked day is among the days": (seen["yesterday"]?.daySteps ?? []).some((x: any) => x.step === seen["yesterday"]?.day),
      });
      const chats = await gql(auth, "Chats", operation("chats").query, { uid: w.uid, offset: 0, limit: 100, msgId: "" });
      // Xplora's own numbers, the same for everyone; more than 1001 to 1024 would be news
      show(`${w.at} sticker numbers in use`, [...new Set((chats.data.chatsNew?.list ?? []).filter((m: any) => m.type === "EMOTICON").map((m: any) => String(payload(m).emoticon_id).slice(0, 12)))].sort());
      const reminders = await gql(auth, "Reminders", "query Reminders($uid: String!) { reminders(uid: $uid) { id start end weekRepeat occurMin status } }", { uid: w.uid });
      const list: any[] = reminders.data.reminders ?? [];
      record(`${w.at} reminders`, reminders.codes.length ? outcome(reminders) : `ok, ${list.length}`, { status: reminders.status, ...(reminders.codes.length && { codes: reminders.codes }), count: list.length, items: shape(list) });
    }

    heading("5. Sending and changing. Each is optional. What's added is removed right after; a sticker and a read mark stay.");
    const names = watches.map((w) => w.child).join(" and ");
    if (groups[0] && (await yes(`  Safe zone: add "Test" in the middle of the Baltic Sea on ${names}'s watches, change it, remove it?\n  The Xplora app may show an alert about it. (y/N) `))) {
      for (const w of watches) {
        await lifecycle(w, "a safe zone", 'one named "Test"', ZONE, "zoneId", { groupId: groups[0].id, name: "Test", lat: "58.5", lng: "20.0", rad: 200, address: "Baltic Sea" }, [["change only its size", { rad: 300 }]], ZONE_FIELDS);
      }
    }
    if (await yes(`  Alarm: add one for Sundays at 03:00 on ${names}'s watches, change it, switch it off, remove it? (y/N) `)) {
      for (const w of watches) {
        await lifecycle(w, "an alarm", 'one named "Test" at 03:00 on Sundays', ALARM, "alarmId", { name: "Test", occurMin: 180, start: 180, weekRepeat: "1000000", timeZone: tz }, [["change only its time", { occurMin: 181, start: 181 }], ["switch it off", { status: "DISABLE" }]], ALARM_FIELDS);
      }
    }
    if (await yes(`  School mode past midnight: add one for Sundays 23:58-00:02 on ${names}'s watches, and remove it? (y/N) `)) {
      for (const w of watches) {
        await lifecycle(w, "a silent time past midnight", "one at 23:58 on Sundays", { list: "silentTimes", add: "addSilentTime", change: "changeSilentTime", remove: "removeSilentTime" }, "silentId", { start: 1438, end: 2, weekRepeat: "1000000", description: "" }, [], ["start", "end", "weekRepeat", "status"]);
      }
    }
    const first = watches[0]!;
    if (await yes(`  Sticker: send a thumbs-up to ${first.child}? (y/N) `)) {
      await read("send a sticker", "sendSticker", { uid: first.uid, emoticonId: "M1014" });
      const chats = await gql(auth, "Chats", operation("chats").query, { uid: first.uid, offset: 0, limit: 1, msgId: "" });
      byType("newest chat after the sticker", chats.data.chatsNew?.list ?? []);
    }
    const unread = watches.find((w) => w.device.unreadChatMessageCount > 0);
    if (!unread) show("mark a message read", "not tried: nothing is unread");
    else if (await yes(`  Read mark: mark the oldest unread message from ${unread.child} as read? It can't be undone. (y/N) `)) {
      const flags = async (): Promise<any[]> => (await gql(auth, "Chats", operation("chats").query, { uid: unread.uid, offset: 0, limit: 100, msgId: "" })).data.chatsNew?.list ?? [];
      const before = (await flags()).filter((m) => m.readFlag === 2);
      const oldest = before.at(-1);
      if (!oldest) show("mark a message read", "not tried: no unread message among the newest 100");
      else {
        await read("mark a message read", "markRead", { uid: unread.uid, msgId: oldest.msgId, id: "" });
        const after = (await flags()).filter((m) => m.readFlag === 2);
        const count = (await gql(auth, "deviceList", operation("devices").query)).data.deviceList?.find((d: any) => (d.user?.id ?? d.id) === unread.uid)?.unreadChatMessageCount;
        show("after marking it", { "it is read": !after.some((m) => m.msgId === oldest.msgId), "others stayed unread": after.length === before.length - 1, "the watch's unread count fell by one": count === unread.device.unreadChatMessageCount - 1 });
      }
    }
    if (await yes(`  Calls: ring a watch and let it ring out, so the server can tell who called? (y/N) `)) {
      const w = watches.at(-1)!;
      await callTest(w, "a call the watch didn't answer", `  Ring ${w.child}'s watch from your phone and let nobody answer, until it stops by itself. Then press Enter. `, "rang the watch");
      if (await yes(`  And the other way: can ${w.child}'s watch ring your phone now, without you answering? (y/N) `)) await callTest(w, "a call from the watch nobody answered", "  Let it ring until it stops by itself. Then press Enter. ", "was rung by the child");
    }
  }

  /** What was refused in "more", in other ways. Each change has its own time or size, so it shows which ones took. */
  async function again(place: Place): Promise<void> {
    heading("4. Trying again what was refused. Everything added is removed right after.");
    const watches = await watchList();
    const names = watches.map((w) => w.child).join(" and ");
    const day = Math.floor((noon(localDay(now(), tz), tz) - 86_400_000) / 1000);
    record("how steps are listed", "noted", shape([(await gql(auth, operation("steps").name, operation("steps").query, { uid: watches[0]!.uid, tz, date: day })).data["userSteps"]]));
    if (await yes(`  Safe zone: add "Test" at the place you gave on ${names}'s watches, change it, remove it?\n  The Xplora app may show an alert about it. (y/N) `)) {
      const groups: any[] = (await gql(auth, operation("zoneGroups").name, operation("zoneGroups").query)).data["safeZoneGroups"] ?? [];
      const zone = { groupId: groups[0]?.id, name: "Test", ...place, rad: 500 };
      const steps: [string, Record<string, unknown>][] = [["size 300 m", { rad: 300 }], ["size 200 m", { rad: 200 }], ["only its name", { name: "Test 2" }], ["only its place", { lat: String(Number(place.lat) + 0.001), lng: place.lng }]];
      const add = (w: Watch, what: string, other: object, then = steps) => lifecycle(w, what, 'one named "Test"', ZONE, "zoneId", { ...zone, ...other }, then, ZONE_FIELDS);
      for (const w of watches) {
        if (await add(w, "a zone of 500 m", {})) {
          // Was the size what was refused before, or the place?
          for (const rad of [300, 200]) await add(w, `a zone of ${rad} m`, { rad }, []);
          continue;
        }
        const others: [string, object][] = [["of 1000 m", { rad: 1000 }], ["without an address", { address: "" }], ...groups.slice(1).map((g, i): [string, object] => [`in group ${i + 2}`, { groupId: g.id }])];
        for (const [how, other] of others) if (await add(w, `a zone ${how}`, other)) break;
      }
    }
    if (await yes(`  Alarm: add one for Sundays at 03:00 on ${names}'s watches, change it in five ways, remove it? (y/N) `)) {
      const all = { name: "Test", weekRepeat: "1000000", timeZone: tz };
      for (const w of watches) {
        await lifecycle(w, "an alarm", 'one named "Test" around 03:00 on Sundays', ALARM, "alarmId", { ...all, occurMin: 180, start: 180 }, [
          ["its time without a start", { occurMin: 182 }],
          ["its time with all the rest", { ...all, occurMin: 183, status: "ENABLE" }],
          ["its time with a start as Xplora keeps it", { occurMin: 184, start: Math.floor(now() / 1000) }],
          ["only its days", { weekRepeat: "0000001" }],
          ["only its name", { name: "Test 2" }],
        ], ALARM_FIELDS);
      }
    }
  }

  await (typeof part === "object" ? again(part) : part === "more" ? more() : tools());
}
