/** Xplora's API imitated. What's seen from the real one and what's assumed: README.md beside this. */
import { createHash } from "node:crypto";
import { buildSchema, executeSync, GraphQLError, NoSchemaIntrospectionCustomRule, parse, specifiedRules, validate } from "graphql";
import { family, olderChat, PARENT, ringing, type Entry, type Fix, type Kid } from "./family.ts";
import { SCHEMA } from "./schema.ts";

export const EMAIL = "parent@example.com";
export const PASSWORD = "correct horse";
export const TIME_ZONE = "Europe/Helsinki";

const APP = "63fa1d10289711ea80b5992f808043b2:27ed7670379511eab4a0f367f8eb1312";
const DAY_MS = 86_400_000;
/** The first bytes of the files a real account had: JPEG with EXIF, AMR, and a video in a 3GP container */
const FILES = {
  photo: Buffer.concat([Buffer.from("ffd8ffe1481845786966", "hex"), Buffer.alloc(40)]).toString("base64"),
  cover: Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.alloc(40)]).toString("base64"),
  voice: Buffer.concat([Buffer.from("#!AMR\n"), Buffer.alloc(40)]).toString("base64"),
  video: Buffer.concat([Buffer.from("00000018667479703367703400", "hex"), Buffer.alloc(40)]).toString("base64"),
};

export type Answer = { status: number; body: string };

class Refusal extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
const AUTH = () => new Refusal("E000004", "Authentication failed.");
const FAILED = { code: "E000001", message: "failed." };

const schema = buildSchema(SCHEMA);
const rules = [...specifiedRules, NoSchemaIntrospectionCustomRule];

const dayIn = (ms: number, timeZone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" }).format(ms);

export class XploraEmulator {
  password = PASSWORD;
  /** Whether the app key still works for signing in */
  keyAccepted = true;
  /** How long a watch takes to answer when it's asked where it is */
  locateMs = 10_000;
  tokenLifeMs = 35 * DAY_MS;
  /** How long it takes to answer */
  answerMs = 0;
  /** Holds a request before it's carried out, or its answer on the way back */
  hold: (name: string, what: "request" | "answer") => Promise<void> | undefined = () => undefined;
  signIns = 0;
  /** Every operation asked for, in order */
  asked: { name: string; variables: Record<string, any> }[] = [];
  /** What the next request gets instead of its answer; "drop" carries it out and loses the answer */
  failNext: ((name: string) => Answer | "drop" | undefined) | null = null;
  /** What gives no usable answer until further notice */
  down: (name: string) => boolean = () => false;
  kids: Kid[];
  /** Calls and alerts of all watches, newest first */
  feed: Entry[];
  private tokens = new Map<string, number>();
  /** From an older watch */
  private zoneRemovedAt = 0;
  private located: { kid: Kid; at: number }[] = [];
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
    ({ kids: this.kids, feed: this.feed } = family(now()));
  }

  count(name: string): number {
    return this.asked.filter((a) => a.name === name).length;
  }

  /** A call nobody answers: the parent rings the watch, or the child rings the parent. */
  ring(kid: Kid, childCalled: boolean): void {
    this.feed.unshift(ringing(kid, Math.floor(this.now() / 1000), childCalled));
  }

  /** Every token stops working, as when Xplora ends a sign-in. */
  endSessions(): void {
    this.tokens.clear();
  }

  handle(headers: Headers, body: string): Answer | "drop" {
    const { operationName: name, query, variables } = JSON.parse(body) as { operationName: string; query: string; variables: Record<string, any> };
    this.asked.push({ name, variables });
    if (this.down(name)) return { status: 502, body: "<html>Bad gateway</html>" };
    const fail = this.failNext?.(name);
    if (fail) this.failNext = null;
    if (fail && fail !== "drop") return fail;
    const answer = this.answer(headers.get("h-backdoor-authorization") ?? "", name, query, variables);
    return fail ?? answer;
  }

  fetcher = async (_url: string, init: RequestInit): Promise<Response> => {
    if (this.answerMs) await new Promise((r) => setTimeout(r, this.answerMs));
    const { operationName } = JSON.parse(String(init.body)) as { operationName: string };
    await this.hold(operationName, "request");
    const r = this.handle(new Headers(init.headers), String(init.body));
    await this.hold(operationName, "answer");
    if (r === "drop") throw new TypeError("connection lost");
    return new Response(r.body, { status: r.status, headers: { "content-type": "application/json; charset=utf-8" } });
  };

  private answer(authorization: string, operationName: string, query: string, variableValues: Record<string, any>): Answer {
    const refused = { status: 400, body: JSON.stringify({ errors: [FAILED] }) };
    let document;
    try {
      document = parse(query);
    } catch {
      return refused;
    }
    if (validate(schema, document, rules).length) return refused;
    this.arrive();
    const { data, errors } = executeSync({ schema, document, operationName, variableValues, rootValue: this.root(authorization) });
    // Wrong variables get no data at all, and still HTTP 200
    const said = errors?.map((e: GraphQLError) => (e.originalError instanceof Refusal ? { code: e.originalError.code, message: e.originalError.message } : FAILED));
    return { status: 200, body: JSON.stringify({ ...(said && { errors: said }), ...(data && { data }) }) };
  }

  private root(authorization: string) {
    const [, scheme, rest = ""] = /^(Open|Bearer) (.*)$/.exec(authorization) ?? [];
    const token = rest.slice(0, rest.lastIndexOf(":"));
    const signedIn = scheme === "Bearer" && APP.endsWith(rest.slice(rest.lastIndexOf(":"))) && (this.tokens.get(token) ?? 0) > this.now();
    const open = scheme === "Open" && this.keyAccepted && rest === APP;
    const answers = { ...this.beforeSignIn(), ...this.afterSignIn() } as Record<string, (args: any) => unknown>;
    const anyone = Object.keys(this.beforeSignIn());
    return Object.fromEntries(
      Object.entries(answers).map(([field, answer]) => [
        field,
        (args: unknown) => {
          if (!(anyone.includes(field) ? open || signedIn : signedIn)) throw AUTH();
          return answer(args);
        },
      ]),
    );
  }

  private beforeSignIn() {
    return {
      checkEmailOrPhoneExist: (a: { email?: string }) => a.email === EMAIL,
      signInWithEmailOrPhone: (a: { emailAddress?: string; password: string }) => {
        this.signIns += 1;
        if (a.emailAddress !== EMAIL || a.password !== createHash("md5").update(this.password).digest("hex")) throw AUTH();
        const token = createHash("md5").update(`token ${this.signIns}`).digest("hex");
        const expires = this.now() + this.tokenLifeMs;
        this.tokens.set(token, expires);
        return { id: "session", token, refreshToken: "refresh", issueDate: String(Math.floor(this.now() / 1000)), expireDate: String(Math.floor(expires / 1000)), valid: true, user: { id: PARENT }, w360: null };
      },
    };
  }

  private afterSignIn() {
    const kid = (uid: string) => this.kids.find((k) => k.id === uid);
    const page = <T>(list: T[], offset = 0, limit = 50) => ({ list: list.slice(offset, offset + limit), remainingMsgs: Math.max(0, list.length - offset - limit) });
    const file = (content: keyof typeof FILES, ...types: string[]) => (a: { uid: string; msgId: string }) => {
      if (!kid(a.uid)?.chats.some((c) => c.msgId === a.msgId && types.includes(c.type))) throw new Refusal("E100008", "The message could not be retrieved");
      return FILES[content];
    };
    const one = <T extends { id: string }>(lists: T[][], id: string): T => {
      const found = lists.flat().find((t) => t.id === id);
      if (!found) throw new Refusal(FAILED.code, FAILED.message);
      return found;
    };
    const silent = (id: string) => one(this.kids.map((k) => k.silent), id);
    const zone = (id: string) => one(this.kids.map((k) => k.zones), id);
    const alarm = (id: string) => one(this.kids.map((k) => k.alarms), id);
    const newId = (what: string) => `${what}-${this.asked.length}-new`;
    const known = (uid: string) => {
      const k = kid(uid);
      if (!k) throw new Refusal(FAILED.code, FAILED.message);
      return k;
    };
    const send = (uid: string, type: string, content: Record<string, unknown>) => {
      const k = known(uid);
      const sent = olderChat(k, type, Math.floor(this.now() / 1000), content, true);
      k.chats.unshift(sent);
      return sent.msgId;
    };
    return {
      deviceList: () => this.kids.map((k) => this.watch(k)),
      askWatchLocate: ({ uid }: { uid: string }) => {
        const k = kid(uid);
        if (k?.reachable) this.located.push({ kid: k, at: this.now() + this.locateMs });
        return Boolean(k);
      },
      locHistory: ({ uid, date, tz, limit }: { uid: string; date?: number | null; tz?: string | null; limit: number }) => {
        const zone = tz ?? "UTC";
        const day = dayIn(date ? date * 1000 : this.now(), zone);
        const kept = (kid(uid)?.history ?? []).filter((f) => dayIn(f.tm * 1000, zone) === day && this.now() - f.tm * 1000 < 4 * DAY_MS);
        return { list: kept.slice(0, limit).map((f) => ({ ...this.fix(f), rad: 42 })) };
      },
      chatsNew: ({ uid, offset, limit }: { uid: string; offset?: number; limit?: number }) => {
        const k = kid(uid);
        return page(k?.chats ?? [], k?.model === "newer" ? 0 : offset, limit);
      },
      notifications: ({ offset, limit }: { offset?: number; limit?: number }) => page(this.feed, offset, limit),
      safeZones: ({ uid }: { uid: string }) => kid(uid)?.zones ?? [],
      silentTimes: ({ uid }: { uid: string }) => kid(uid)?.silent ?? [],
      alarms: ({ uid }: { uid: string }) => kid(uid)?.alarms ?? [],
      contacts: ({ uid }: { uid?: string }) => ({ contacts: kid(uid ?? "")?.contacts ?? [] }),
      fetchChatImage: file("photo", "IMAGE"),
      fetchChatVoice: file("voice", "VOICE"),
      fetchChatMp3: file("voice", "MP3"),
      fetchChatShortVideo: file("video", "SHORT_VIDEO"),
      fetchChatShortVideoCover: file("cover", "SHORT_VIDEO"),
      safeZoneGroups: () => [{ id: "group-1", name: "Home", status: "ENABLE" }, { id: "group-2", name: "School", status: "ENABLE" }],
      reminders: () => [],
      userSteps: ({ uid, tz, date }: { uid: string; tz?: string; date: number }) => {
        const k = known(uid);
        const day = dayIn(date * 1000, tz ?? "UTC");
        const step = day === dayIn(this.now(), tz ?? "UTC") ? k.steps : (k.pastSteps[day] ?? 0);
        return { day: step, daySteps: [{ key: day, step }], monthSteps: [{ key: day.slice(0, 7), step }], timeSteps: [{ key: `${day}T12`, step }] };
      },
      sendChatText: ({ uid, text }: { uid: string; text: string }) => send(uid, "TEXT", { text }),
      sendChatEmoticon: ({ uid, emoticonId }: { uid: string; emoticonId: string }) => send(uid, "EMOTICON", { emoticon_id: emoticonId.slice(1) }),
      setReadChatMsg: ({ uid, msgId }: { uid: string; msgId?: string }) => {
        const found = kid(uid)?.chats.find((c) => c.msgId === msgId);
        if (found?.readFlag === 2) Object.assign(found, { readFlag: 1, markedAt: this.now() });
        return found ? 1 : 0;
      },
      addSafeZone: ({ uid, name, lat, lng, rad, address }: { uid: string; name: string; lat: string; lng: string; rad: number; address: string }) => {
        if (rad < 300) throw new Refusal(FAILED.code, FAILED.message);
        if (known(uid).model === "older" && this.now() - this.zoneRemovedAt < 60_000) throw new Refusal("E200011", "failed.");
        const added = { id: newId("zone"), name, lat, lng, rad, address };
        known(uid).zones.push(added);
        return added;
      },
      modifySafeZone: ({ zoneId, ...changes }: { zoneId: string; rad?: number }) => {
        if ((changes.rad ?? 300) < 300) throw new Refusal(FAILED.code, FAILED.message);
        Object.assign(zone(zoneId), changes);
        return 1;
      },
      removeSafeZone: ({ zoneId }: { zoneId: string }) => {
        const found = zone(zoneId);
        if (this.kids.some((k) => k.model === "older" && k.zones.includes(found))) this.zoneRemovedAt = this.now();
        for (const k of this.kids) k.zones = k.zones.filter((z) => z !== found);
        return 1;
      },
      addAlarm: ({ uid, name, occurMin, weekRepeat }: { uid: string; name?: string; occurMin: number; weekRepeat: string }) => {
        const added = { id: newId("alarm"), name: name ?? "", occurMin, start: Math.floor(this.now() / 1000), weekRepeat, status: "ENABLE" as const };
        known(uid).alarms.push(added);
        return added;
      },
      modifyAlarm: ({ alarmId, timeZone: _timeZone, start, ...changes }: { alarmId: string; timeZone?: string; start?: number }) => {
        const found = alarm(alarmId);
        const edits = Object.keys(changes).some((field) => field !== "status");
        if (edits && this.kids.some((k) => k.model === "older" && k.alarms.includes(found))) throw new Refusal("E100000", "failed.");
        Object.assign(found, changes, start && start > 1440 && { start });
        return 1;
      },
      removeAlarm: ({ alarmId }: { alarmId: string }) => {
        const found = alarm(alarmId);
        for (const k of this.kids) k.alarms = k.alarms.filter((x) => x !== found);
        return 1;
      },
      addSilentTime: ({ uid, start, end, weekRepeat, description }: { uid: string; start: number; end: number; weekRepeat: string; description?: string }) => {
        const added = { id: newId("silent"), start, end, weekRepeat, description: description ?? "", status: "ENABLE" as const };
        kid(uid)?.silent.push(added);
        return added;
      },
      modifySilentTime: ({ silentId, ...changes }: { silentId: string }) => (Object.assign(silent(silentId), changes), 1),
      setEnableSilentTime: ({ silentId, status }: { silentId: string; status: "ENABLE" | "DISABLE" }) => ((silent(silentId).status = status), 1),
      removeSilentTime: ({ silentId }: { silentId: string }) => {
        const found = silent(silentId);
        for (const k of this.kids) k.silent = k.silent.filter((t) => t !== found);
        return 1;
      },
    };
  }

  private fix(f: Fix) {
    return { ...f, lat: String(f.lat), lng: String(f.lng) };
  }

  private watch(k: Kid) {
    return {
      id: `watch-${k.id}`,
      name: k.model === "newer" ? "X6Play" : "XGO2",
      guardianType: "FIRST",
      onlineStatus: k.reachable ? "ONLINE" : "OFFLINE",
      battery: k.battery,
      unreadChatMessageCount: k.chats.filter((c) => c.readFlag === 2 || this.now() - (c.markedAt ?? 0) < 60_000).length,
      stepsInfo: { todaysSteps: k.steps },
      user: { id: k.id, name: k.name },
      location: { ...this.fix(k.position), rad: 42, isInSafeZone: Boolean(k.inZone), safeZoneLabel: k.inZone, battery: k.battery, isCharging: false },
    };
  }

  /** Watches that were asked where they are, and have had the time to answer. */
  private arrive(): void {
    const due = this.located.filter((l) => l.at <= this.now());
    this.located = this.located.filter((l) => l.at > this.now());
    for (const { kid, at } of due) {
      kid.position = { ...kid.position, tm: Math.floor(at / 1000), lat: kid.position.lat + 0.001, locateType: "GPS" };
      kid.history.push(kid.position);
    }
  }
}
