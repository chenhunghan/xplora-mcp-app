/**
 * Xplora's answers as the tools report them. Fields come and go between watch
 * models, and numbers arrive as strings too, so everything is read leniently
 * and left out when it's missing.
 */
import { localTime, weekday } from "../time.js";
import { epochMs } from "./api.js";

type Raw = Record<string, any>;

const num = (v: unknown): number | undefined => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

/** Without the keys whose value is undefined */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export interface Child {
  /** The child's user id: what every per-child request takes */
  uid: string;
  name: string;
  device: Raw;
}

export function children(devices: unknown): Child[] {
  return list(devices).flatMap((d) => {
    const uid = str(d["user"]?.id) ?? str(d["id"]);
    return uid ? [{ uid, name: str(d["user"]?.name) ?? str(d["name"]) ?? "Unnamed watch", device: d }] : [];
  });
}

export interface Zone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters?: number;
  address?: string;
}

export function zones(raw: unknown): Zone[] {
  return list(raw).flatMap((z) => {
    const [lat, lng] = [num(z["lat"]), num(z["lng"])];
    return lat === undefined || lng === undefined ? [] : [compact({ id: String(z["id"]), name: str(z["name"]) ?? "Unnamed zone", lat, lng, radiusMeters: num(z["rad"]), address: str(z["address"]) })];
  });
}

/** Xplora wants a group for a new zone: the one with the zone's name, else the first. */
export function zoneGroup(raw: unknown, name: string): string | undefined {
  const groups = list(raw);
  return str((groups.find((g) => str(g["name"])?.toLowerCase() === name.toLowerCase()) ?? groups[0])?.["id"]);
}

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

const SOURCES: Record<string, string> = { GPS: "gps", WIFI: "wifi", CELL: "cell", LBS: "cell" };

export interface Position {
  lat: number;
  lng: number;
  at: string;
  minutesAgo: number;
  accuracyMeters?: number;
  source?: string;
  address?: string;
  /** The safe zone the watch says it's in */
  safeZone?: string;
  /** When it's in none: the closest one, measured from its centre */
  nearestSafeZone?: { name: string; distanceMeters: number };
  map: string;
}

export function locatedAt(location: unknown): number {
  return epochMs((location as Raw | null)?.["tm"]) ?? 0;
}

export function position(location: unknown, zones: Zone[], timeZone: string, now: number): Position | null {
  const l = (location ?? {}) as Raw;
  const [lat, lng, tm] = [num(l["lat"]), num(l["lng"]), locatedAt(l)];
  if (lat === undefined || lng === undefined || (lat === 0 && lng === 0) || !tm) return null;
  const inside = l["isInSafeZone"] ? (str(l["safeZoneLabel"]) ?? "a safe zone") : undefined;
  const nearest = inside ? undefined : zones.map((z) => ({ name: z.name, distanceMeters: distanceMeters({ lat, lng }, z) })).sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
  return compact({
    lat,
    lng,
    at: localTime(tm, timeZone),
    minutesAgo: Math.max(0, Math.round((now - tm) / 60_000)),
    accuracyMeters: num(l["rad"]),
    source: SOURCES[String(l["locateType"]).toUpperCase()],
    address: str(l["addr"]),
    safeZone: inside,
    nearestSafeZone: nearest,
    map: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
  });
}

export function watch(child: Child) {
  const d = child.device;
  return compact({
    batteryPercent: num(d["location"]?.battery) ?? num(d["battery"]),
    charging: d["location"]?.isCharging == null ? undefined : Boolean(d["location"].isCharging),
    online: d["onlineStatus"] == null ? undefined : d["onlineStatus"] === "ONLINE",
    stepsToday: num(d["stepsInfo"]?.todaysSteps),
    unreadMessages: num(d["unreadChatMessageCount"]),
  });
}

/** One day's; null when Xplora doesn't know. */
export const steps = (raw: unknown): number | null => num((raw as Raw | null)?.["day"]) ?? null;

export interface Stay {
  from: string;
  to: string;
  lat: number;
  lng: number;
  near?: string;
  address?: string;
  source?: string;
  fixes: number;
}

/** Fixes this close to where a stay began belong to it */
const STAY_METERS = 150;

/** A day's fixes, oldest first, with those that didn't move folded into one stay. */
export function stays(history: unknown, zones: Zone[], timeZone: string, day: string): Stay[] {
  const points = list((history as Raw | null)?.["list"])
    .flatMap((p) => {
      const [lat, lng, tm] = [num(p["lat"]), num(p["lng"]), epochMs(p["tm"])];
      return lat === undefined || lng === undefined || tm === null ? [] : [{ lat, lng, tm, at: localTime(tm, timeZone), raw: p }];
    })
    .filter((p) => p.at.startsWith(day))
    .sort((a, b) => a.tm - b.tm);
  const out: Stay[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last && distanceMeters(last, p) <= STAY_METERS) {
      last.to = p.at;
      last.fixes += 1;
      continue;
    }
    const zone = zones.map((z) => ({ z, d: distanceMeters(p, z) })).filter(({ z, d }) => d <= Math.max(z.radiusMeters ?? 0, STAY_METERS)).sort((a, b) => a.d - b.d)[0];
    out.push(compact({ from: p.at, to: p.at, lat: p.lat, lng: p.lng, near: zone?.z.name, address: str(p.raw["addr"]), source: SOURCES[String(p.raw["locateType"]).toUpperCase()], fixes: 1 }));
  }
  return out;
}

/** The app's stickers, 1001 onwards, as the closest emoji */
export const STICKERS = "😄 😏 😘 😅 😂 😭 😍 😎 😜 😳 🥱 👏 😡 👍 😊 😓 🍧 😮 😴 🎁 😒 ☺️ 😥 🌹".split(" ");

function sticker(id: unknown): string {
  const number = /\d{4}/.exec(String(id ?? ""))?.[0];
  return STICKERS[Number(number) - 1001] ?? `a sticker this server has no emoji for (number ${number ?? "missing"})`;
}

function payload(entry: Raw): Raw {
  const d = entry["data"];
  if (typeof d !== "string") return d && typeof d === "object" ? d : {};
  try {
    const parsed: unknown = JSON.parse(d);
    return parsed && typeof parsed === "object" ? (parsed as Raw) : { text: d };
  } catch {
    return { text: d };
  }
}

/** Message types whose content is opened separately, by what they're called here */
export const MEDIA = { IMAGE: "photo", VOICE: "voice", MP3: "audio", SHORT_VIDEO: "video" } as const;

/** 1 is read: seen on two watches, whose unread counts matched. Community clients say otherwise. */
const UNREAD = 2;

export interface Message {
  at?: string;
  from: string;
  kind: string;
  /** What was written, or the sticker as an emoji */
  text?: string;
  /** For xplora_open_media */
  messageId?: string;
  seconds?: number;
  unread?: true;
}

/** A chat between the account's owner and one child, oldest first. */
export function messages(chats: unknown, child: Child, me: string, timeZone: string): Message[] {
  return list((chats as Raw | null)?.["list"])
    .map((m) => ({ m, tm: epochMs(m["create"]) ?? 0 }))
    .sort((a, b) => a.tm - b.tm)
    .map(({ m, tm }) => {
      const d = payload(m);
      const type = String(m["type"] ?? "").toUpperCase();
      const sender = str(m["sender"]?.id);
      const media = MEDIA[type as keyof typeof MEDIA];
      // Newer watches put a text of their own beside a sticker, which says nothing about it
      const text = type === "EMOTICON" ? sticker(d["emoticon_id"] ?? d["emoji_id"]) : (str(d["text"]) ?? str(d["Text"]));
      const deleted = Number(d["delete_flag"]) === 1;
      return compact({
        at: tm ? localTime(tm, timeZone) : undefined,
        from: sender === me ? "you" : sender === child.uid ? child.name : (str(d["sender_name"]) ?? "someone else"),
        kind: deleted ? "deleted" : (media ?? (type === "EMOTICON" ? "sticker" : type.toLowerCase() || "unknown")),
        text: deleted ? undefined : text,
        messageId: media && !deleted ? str(m["msgId"]) : undefined,
        seconds: media ? num(d["duration"]) : undefined,
        unread: sender !== me && Number(m["readFlag"]) === UNREAD ? (true as const) : undefined,
      });
    });
}

/** What the child sent that's still unread, oldest first. */
export function unreadIds(chats: unknown, child: Child): string[] {
  return list((chats as Raw | null)?.["list"])
    .filter((m) => str(m["sender"]?.id) === child.uid && Number(m["readFlag"]) === UNREAD)
    .sort((a, b) => (epochMs(a["create"]) ?? 0) - (epochMs(b["create"]) ?? 0))
    .flatMap((m) => str(m["msgId"]) ?? []);
}

const EVENTS: Record<string, string> = {
  CALL_LOG: "call",
  SOS: "sos",
  LOW_POWER: "low battery",
  POWER_ON: "watch turned on",
  POWER_OFF: "watch turned off",
  ARRIVE_SAFE_ZONE: "arrived at safe zone",
  LEAVE_SAFE_ZONE: "left safe zone",
};

/** The account's feed (calls, SOS, battery, power), newest first. */
export function notifications(feed: unknown, kids: Child[], timeZone: string) {
  return list((feed as Raw | null)?.["list"])
    .map((n) => ({ n, tm: epochMs(n["create"]) ?? 0 }))
    .sort((a, b) => b.tm - a.tm)
    .map(({ n, tm }) => {
      const d = payload(n);
      const type = String(n["type"] ?? "").toUpperCase();
      const about = [str(n["sender"]?.id), str(n["receiver"]?.id)];
      const [lat, lng] = [num(d["lat"]), num(d["lng"])];
      const seconds = num(d["duration"]);
      const [mode, detail] = [num(d["call_mode"]), num(d["call_mode_detail"])];
      const child = (kids.find((k) => k.uid === about[0]) ?? kids.find((k) => k.uid === about[1]))?.name;
      return compact({
        at: tm ? localTime(tm, timeZone) : undefined,
        child,
        event: EVENTS[type] ?? (type.toLowerCase().replaceAll("_", " ") || "unknown"),
        ...(type === "CALL_LOG" && {
          with: str(d["call_name"]),
          // The sender is the child either way
          caller: { 1: child ?? "the child", 2: str(d["call_name"]) ?? "the other side" }[Number(d["call_type"])],
          number: str(d["call_number"]),
          seconds,
          answered: !(detail === 50 || mode === 2 || seconds === 0),
        }),
        ...(type !== "CALL_LOG" && {
          batteryPercent: num(d["battery"]),
          place: str(d["address"]) ?? str(d["poi"]),
          text: str(d["text"]),
          position: lat !== undefined && lng !== undefined && (lat || lng) ? { lat, lng } : undefined,
        }),
      });
    });
}

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const weekRepeat = (days: Weekday[]): string => WEEKDAYS.map((d) => (days.includes(d) ? "1" : "0")).join("");
const days = (repeat: unknown): Weekday[] | undefined => (/^[01]{7}$/.test(String(repeat)) ? WEEKDAYS.filter((_, i) => String(repeat)[i] === "1") : undefined);

/** "07:30" ↔ minutes since midnight */
export const minutes = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const clock = (v: unknown): string | undefined => {
  const n = num(v);
  return n === undefined || n < 0 || n > 1440 ? undefined : `${String(Math.floor(n / 60) % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
};

export function silentTimes(raw: unknown) {
  return list(raw).map((s) => compact({ id: String(s["id"]), from: clock(s["start"]), to: clock(s["end"]), days: days(s["weekRepeat"]), on: s["status"] === "ENABLE", name: str(s["description"]) }));
}

/**
 * School mode as the Xplora app calls it: worked out from the silent times,
 * because Xplora doesn't say whether a watch is in it. `activeNow` is left out
 * when a switched-on time can't be read. `until` is when none of them holds the
 * watch any more, and is left out when that can't be told or isn't within a day.
 */
export function schoolMode(raw: unknown, timeZone: string, now: number) {
  if (!Array.isArray(raw)) return undefined;
  const local = localTime(now, timeZone);
  const today = weekday(local.slice(0, 10));
  const at = minutes(local.slice(11, 16));
  const on = list(raw).filter((s) => s["status"] === "ENABLE");
  const times = on.map((s) => ({ start: num(s["start"]), end: num(s["end"]), repeat: String(s["weekRepeat"]) }));
  const inDay = (minute: number | undefined): minute is number => Number.isInteger(minute) && minute! >= 0 && minute! <= 1440;
  const known = times.flatMap(({ start, end, repeat }) => (inDay(start) && inDay(end) && start !== end && /^(?=.*1)[01]{7}$/.test(repeat) ? [{ start, end, repeat }] : []));
  const unclear = known.length < times.length;
  /** The latest end of those that hold this minute, both counted from the start of today; 0 when none does */
  const heldUntil = (minute: number): number => {
    const [day, time] = [Math.floor(minute / 1440), minute % 1440];
    let end = 0;
    for (const t of known) {
      const overnight = t.end < t.start;
      if (t.repeat[(today + day) % 7] === "1" && time >= t.start && (overnight || time < t.end)) end = Math.max(end, day * 1440 + t.end + (overnight ? 1440 : 0));
      if (overnight && t.repeat[(today + day + 6) % 7] === "1" && time < t.end) end = Math.max(end, day * 1440 + t.end);
    }
    return end;
  };
  const tomorrow = at + 1440;
  let until = heldUntil(at);
  while (until && until < tomorrow) {
    const next = heldUntil(until);
    if (!next) break;
    until = next;
  }
  return compact({ switchedOn: on.length > 0, activeNow: until ? true : unclear ? undefined : false, until: until && !unclear && until < tomorrow ? clock(until % 1440) : undefined });
}

export function alarms(raw: unknown) {
  return list(raw).map((a) => compact({ id: String(a["id"]), at: clock(a["occurMin"]) ?? clock(a["start"]), days: days(a["weekRepeat"]), on: a["status"] === "ENABLE", name: str(a["name"]) }));
}

export function contacts(raw: unknown) {
  return list((raw as Raw | null)?.["contacts"]).map((c) =>
    compact({
      name: str(c["name"]),
      number: str(c["phoneNumber"]) && [str(c["countryPhoneNumber"])?.replace(/^\+?/, "+"), str(c["phoneNumber"])].filter(Boolean).join(" "),
      guardian: ["FIRST", "SECOND"].includes(String(c["guardianType"])) ? true : undefined,
    }),
  );
}
