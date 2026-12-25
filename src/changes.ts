/** The tools that send or change something. Asking the user first is the app's business; nothing is repeated when the outcome is unknown. */
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { Answer } from "./account.js";
import type { Account } from "./server.js";
import { dayAfter, localDay, localTime, moment, weekday } from "./time.js";
import { fail, guarded, ok, ToolError } from "./tool-result.js";
import type { OperationName } from "./xplora/operations.js";
import * as read from "./xplora/read.js";

const HOUR = 3_600_000;
/** Twice is not once */
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;
const LIMITS = { messages: { limit: 20, windowMs: HOUR }, changes: { limit: 20, windowMs: HOUR } };
const SETTINGS = "Look in xplora_watch_settings.";
/** How long school mode can be on "for now" */
const LONGEST_MS = 12 * HOUR;
/** An alarm that rings once stays this long after it, so it can ring to its end */
const RING_MS = 15 * 60_000;
/** In meters: Xplora refuses smaller ones */
const SMALLEST_ZONE = 300;
/** An older watch's answer to any edit of an alarm, which then stays as it was */
const NO_EDITS = "E100000";
/** Read marks are one request each */
const MARKS = 20;

export const ChildName = z.string().min(1).max(80).describe("The child's name, or part of it");
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");
const Days = z.array(z.enum(read.WEEKDAYS)).min(1).max(7);
const Id = z.string().min(1).max(200).optional().describe("From xplora_watch_settings; every action except add");
const Action = z.enum(["add", "change", "on", "off", "remove"]);

export interface Tools {
  origin: string;
  account: Account;
  ask: (name: OperationName, variables?: Record<string, unknown>, latest?: boolean) => Promise<{ data: unknown; userId: string }>;
  one: (name?: string, latest?: boolean) => Promise<read.Child>;
  timeZone: () => Promise<string>;
  removalNote: string | undefined;
}

/** Yes is true, a number, an id or the new entry, depending on the change */
const took = (a: Answer) => a.ok && Boolean(a.data || a.data === 0);
/** Xplora or this server's limit said no. Anything else that isn't a yes may have been done */
const refused = (a: Answer) => (a.ok ? a.data === false : !a.maybeDone);

export function registerChanges(server: McpServer, { origin, account, ask, one, timeZone, removalNote }: Tools): void {
  const removedLater = (done: string) => (removalNote ? `${done} (${removalNote})` : done);
  /** Runs one change, never repeated. `check` says where to see whether it went through. */
  const change = async (budget: keyof typeof LIMITS, run: () => Promise<Answer>, done: string | (() => Promise<string>), check = SETTINGS): Promise<CallToolResult> => {
    const { limit, windowMs } = LIMITS[budget];
    if (!(await account.rateLimit(budget, limit, windowMs)).ok) return fail(`${limit} ${budget} in the last hour is this server's limit. Nothing was done.`);
    const a = await run().catch((err: unknown): Answer => {
      if (err instanceof ToolError) throw err;
      // The Durable Object went away, for example for an update: it may have sent it by then
      return { ok: false, message: "This server lost track of it.", maybeDone: true };
    });
    if (took(a)) return ok({ done: typeof done === "string" ? done : await done() });
    if (a.ok && a.data === false) return fail("Xplora didn't accept it. Nothing was done.");
    if (a.ok) return fail(`Xplora didn't confirm it. It may have gone through: don't do it again. ${check}`);
    if (a.maybeDone) return fail(`${a.message} It may have gone through: don't do it again. ${check}`);
    return fail(`${a.message} Nothing was done.${fixAt(a)}`);
  };
  const fixAt = (a: Answer) => (!a.ok && a.needsSetup ? ` The user fixes that at ${origin}/setup.` : "");
  const request = (name: OperationName, variables: Record<string, unknown>) => () => account.request(name, variables);
  const status = (action: "on" | "off") => (action === "on" ? "ENABLE" : "DISABLE");
  const missing = (what: string) => new ToolError(`${what} Nothing was done.`);
  /** Whether this server removes it by itself, at a time that a change wouldn't move */
  const temporary = async (uid: string, kind: "silentTime" | "alarm", id: string) => (await account.temporary(uid, kind)).some((t) => t.id === id);

  server.registerTool(
    "xplora_send_message",
    {
      title: "Send a message",
      description: "Sends a text message or one sticker from the user to one child's watch.",
      inputSchema: z.object({
        child: ChildName,
        text: z.string().trim().min(1).max(300).optional(),
        sticker: z.enum(read.STICKERS as [string, ...string[]]).optional().describe("Instead of text"),
      }),
      annotations: WRITE,
    },
    ({ child, text, sticker }) =>
      guarded(async () => {
        if (Boolean(text) === Boolean(sticker)) throw missing("Send either a text or a sticker.");
        const c = await one(child);
        const send = text ? request("sendText", { uid: c.uid, text }) : request("sendSticker", { uid: c.uid, emoticonId: `M${1001 + read.STICKERS.indexOf(sticker!)}` });
        return change("messages", send, `Sent to ${c.name}: ${text ?? sticker}`, "Look in xplora_messages.");
      }),
  );

  server.registerTool(
    "xplora_mark_read",
    {
      title: "Mark messages as read",
      description: `Marks what a child sent as read, oldest first, up to ${MARKS} at a time. The user's Xplora app then no longer shows them as new, and it can't be undone.`,
      inputSchema: z.object({ child: ChildName }),
      annotations: { ...WRITE, idempotentHint: true },
    },
    ({ child }) =>
      guarded(async () => {
        const c = await one(child);
        const unread = read.unreadIds((await ask("chats", { uid: c.uid, offset: 0, limit: 100, msgId: "" }, true)).data, c);
        if (!unread.length) return ok({ done: `Nothing from ${c.name} is unread among the newest messages.` });
        const now = unread.slice(0, MARKS);
        const all = async (): Promise<Answer> => {
          for (const [i, msgId] of now.entries()) {
            const a = await account.request("markRead", { uid: c.uid, msgId, id: "" });
            if (a.ok) continue;
            if (i && !a.maybeDone) throw new ToolError(`${i} of ${now.length} were marked, the rest weren't: ${a.message}${fixAt(a)}`);
            return i ? { ...a, message: `${i} of ${now.length} were marked, then: ${a.message}` } : a;
          }
          return { ok: true, data: true, userId: "" };
        };
        return change("changes", all, `Marked ${now.length} from ${c.name} as read${unread.length > now.length ? `; ${unread.length - now.length} more are unread` : ""}. The unread count can take a while to follow.`, "Look in xplora_messages.");
      }),
  );

  server.registerTool(
    "xplora_school_mode_now",
    {
      title: "School mode for now",
      description:
        "Puts one child's watch in school mode (silent, can't be used) from now until a time in the next 12 hours, and ends it by itself; or stops it early. For hours that repeat every week, use xplora_silent_time.",
      inputSchema: z.object({ child: ChildName, action: z.enum(["start", "stop"]), until: Clock.optional().describe("HH:MM in the family's time zone; for start") }),
      annotations: WRITE,
    },
    ({ child, action, until }) =>
      guarded(async () => {
        const [c, tz] = await Promise.all([one(child), timeZone()]);
        const clock = (at: number) => localTime(at, tz).slice(11, 16);
        /** By all of its silent times, and what was just added; undefined when Xplora doesn't say */
        const schoolMode = async (...added: object[]) => {
          const a = await account.request("silentTimes", { uid: c.uid }, true).catch(() => undefined);
          return a?.ok && Array.isArray(a.data) ? read.schoolMode([...a.data, ...added], tz, Date.now()) : undefined;
        };
        if (action === "stop") {
          const end = async (): Promise<Answer> => {
            const a = await account.endTemporary(c.uid, "silentTime");
            if (a.ok && a.mayCome) throw new ToolError(`School mode for now isn't on ${c.name}'s watch at the moment. But Xplora never confirmed that it was started, so it can still come on. Then it ends by itself at ${clock(a.mayCome)}, or stop it again.`);
            return a.ok && !a.data ? { ok: false, message: `This server didn't put ${c.name}'s watch in school mode. If it's in its weekly hours, switch those off with xplora_silent_time.` } : a;
          };
          return change("changes", end, async () => {
            const { activeNow, until: later } = (await schoolMode()) ?? {};
            if (activeNow) return `Ended what was started for now, but ${c.name}'s watch is still in school mode${later ? ` until ${later}` : ""} by its other silent times. xplora_silent_time switches those off.`;
            return activeNow === false ? `Ended school mode on ${c.name}'s watch` : `Ended what was started for now on ${c.name}'s watch. Whether another silent time is on couldn't be checked.`;
          });
        }
        if (!until) throw missing("Starting it needs until.");
        const now = Date.now();
        const today = localDay(now, tz);
        const later = moment(today, until, tz);
        const end = later > now ? later : moment(dayAfter(today), until, tz);
        if (end - now > LONGEST_MS) throw missing(`${until} is more than 12 hours away. For regular hours use xplora_silent_time.`);
        if (end - now < 2 * 60_000) throw missing(`${until} is less than two minutes away.`);
        const start = read.minutes(clock(now));
        const silent = { start, end: read.minutes(until), weekRepeat: read.weekRepeat([read.WEEKDAYS[weekday(today)]!]), description: "" };
        let mayCome = 0;
        const add = async (): Promise<Answer> => {
          const a = await account.replaceTemporary("silentTime", c.uid, silent, end);
          mayCome = a.mayCome ?? 0;
          if (!a.ok && a.ended === undefined) {
            if (a.maybeDone) throw new ToolError(`${a.message} The school mode that was on may have ended, and no new one was started. ${SETTINGS}`);
            return { ...a, message: `${a.message} An earlier school mode couldn't be ended, so no new one was started.` };
          }
          if (!a.ended || (a.ok && a.data)) return a;
          const [why, maybe] = a.ok ? (a.data === false ? ["Xplora didn't accept it.", false] : ["Xplora didn't confirm it.", true]) : [a.message, a.maybeDone];
          throw new ToolError(`${why} The school mode that was on has ended${maybe ? `. The new one may have started: don't do it again. ${SETTINGS}` : ", and no new one was started."}`);
        };
        return change("changes", add, async () => {
          const { activeNow, until: later } = (await schoolMode({ ...silent, status: "ENABLE" })) ?? {};
          if (Date.now() >= end && !activeNow) return `${c.name}'s watch was put in school mode until ${until}, which is over by now. This server takes it off.`;
          const itself = later === until ? "It ends by itself." : `What was started now ends by itself at ${until}, but ${later ? "other silent times go on" : "other silent times may go on"} after that.`;
          return removedLater(`${c.name}'s watch is in school mode until ${later ?? `at least ${until}`}, once it has heard about it from Xplora. ${itself}${mayCome > end ? ` An earlier start that Xplora never confirmed could still keep it silent until ${clock(mayCome)}.` : ""}`);
        });
      }),
  );

  server.registerTool(
    "xplora_silent_time",
    {
      title: "Change school mode's hours",
      description:
        "Adds, changes, switches on or off, or removes one of a watch's silent times: when it's in school mode and can't be used. They repeat every week; for once, use xplora_school_mode_now.",
      inputSchema: z.object({ child: ChildName, action: Action, id: Id, from: Clock.optional().describe("HH:MM; for add and change"), to: Clock.optional().describe("HH:MM; for add and change"), days: Days.optional().describe("For add and change") }),
      annotations: WRITE,
    },
    ({ child, action, id, from, to, days }) =>
      guarded(async () => {
        const c = await one(child);
        const times = { ...(from && { start: read.minutes(from) }), ...(to && { end: read.minutes(to) }), ...(days && { weekRepeat: read.weekRepeat(days) }) };
        if (action === "add") {
          if (!from || !to || !days) throw missing("Adding a silent time needs from, to and days.");
          return change("changes", request("addSilentTime", { uid: c.uid, ...times, description: "" }), `Added for ${c.name}: ${from}–${to}, ${days.join(" ")}`);
        }
        const current = read.silentTimes((await ask("silentTimes", { uid: c.uid }, true)).data).find((s) => s.id === id);
        if (!id || !current) throw missing(`${c.name}'s watch has no silent time with that id. Get the ids from xplora_watch_settings.`);
        const what = `${c.name}'s silent time ${current.from}–${current.to}`;
        if (action === "remove") return change("changes", request("removeSilentTime", { silentId: id }), `Removed ${what}`);
        if (action !== "change") return change("changes", request("switchSilentTime", { silentId: id, status: status(action) }), `Turned ${action} ${what}`);
        if (!Object.keys(times).length) throw missing("Say what to change: from, to or days.");
        if (await temporary(c.uid, "silentTime", id)) throw missing("This one is school mode for now, which ends by itself. For another end, start it again with xplora_school_mode_now.");
        // All of it, not only what's new: whether every watch keeps what's left out isn't known
        const { from: start, to: end, days: on } = current;
        const kept = { ...(start && { start: read.minutes(start) }), ...(end && { end: read.minutes(end) }), ...(on && { weekRepeat: read.weekRepeat(on) }) };
        return change("changes", request("changeSilentTime", { silentId: id, ...kept, ...times }), `Changed ${what}`);
      }),
  );

  server.registerTool(
    "xplora_alarm",
    {
      title: "Change an alarm",
      description:
        "Adds, changes, switches on or off, or removes an alarm on a child's watch, also as a reminder: its name can say what for. Give days for one that repeats every week, or once: true for the next time it's that hour (or that hour on the one day given), after which it's removed by itself.",
      inputSchema: z.object({ child: ChildName, action: Action, id: Id, at: Clock.optional().describe("HH:MM; for add and change"), days: Days.optional().describe("For add and change"), once: z.boolean().default(false).describe("For add"), name: z.string().trim().min(1).max(30).optional() }),
      annotations: WRITE,
    },
    ({ child, action, id, at, days, once, name }) =>
      guarded(async () => {
        const [c, tz] = await Promise.all([one(child), timeZone()]);
        if (action === "add") {
          if (!at || (!days && !once)) throw missing("Adding an alarm needs at, and days or once.");
          // Xplora insists on a start, and keeps the moment of adding instead
          const rest = { name: name ?? "Alarm", occurMin: read.minutes(at), start: read.minutes(at), timeZone: tz };
          if (!once) return change("changes", request("addAlarm", { uid: c.uid, ...rest, weekRepeat: read.weekRepeat(days!) }), `Added for ${c.name}: ${at}, ${days!.join(" ")}, every week`);
          if (days && days.length > 1) throw missing("An alarm that rings once has one day.");
          const now = Date.now();
          let day = localDay(now, tz);
          while (moment(day, at, tz) <= now || (days && read.WEEKDAYS[weekday(day)] !== days[0])) day = dayAfter(day);
          const rings = moment(day, at, tz);
          const add = () => account.addTemporary("alarm", c.uid, { ...rest, weekRepeat: read.weekRepeat([read.WEEKDAYS[weekday(day)]!]) }, rings + RING_MS);
          return change("changes", add, async () => (Date.now() < rings ? removedLater(`Added for ${c.name}: ${at} on ${day}, once`) : `Added for ${c.name}: ${at} on ${day}, once. But Xplora took so long that this had passed by then, so it may not have rung. It's removed by itself.`));
        }
        const current = read.alarms((await ask("alarms", { uid: c.uid }, true)).data).find((a) => a.id === id);
        if (!id || !current) throw missing(`${c.name}'s watch has no alarm with that id. Get the ids from xplora_watch_settings.`);
        const what = `${c.name}'s alarm at ${current.at}`;
        if (action === "remove") return change("changes", request("removeAlarm", { alarmId: id }), `Removed ${what}`);
        if (action !== "change") return change("changes", request("changeAlarm", { alarmId: id, status: status(action) }), `Turned ${action} ${what}`);
        const changes = { ...(at && { occurMin: read.minutes(at) }), ...(days && { weekRepeat: read.weekRepeat(days) }), ...(name && { name }) };
        if (!Object.keys(changes).length) throw missing("Say what to change: at, days or name.");
        if (await temporary(c.uid, "alarm", id)) throw missing("This alarm rings once and is then removed by itself. Remove it and add a new one instead.");
        const edit = async (): Promise<Answer> => {
          const edited = await account.request("changeAlarm", { alarmId: id, ...changes });
          const [clock, on] = [at ?? current.at, days ?? current.days];
          if (edited.ok || edited.code !== NO_EDITS || !clock || !on) return edited;
          // A new one takes its place, added first: if that fails, the old one is still there
          const added = await account.request("addAlarm", { uid: c.uid, name: name ?? current.name ?? "Alarm", occurMin: read.minutes(clock), start: read.minutes(clock), weekRepeat: read.weekRepeat(on), timeZone: tz });
          const newId = added.ok && (added.data as { id?: unknown } | null)?.id;
          if (!newId) return added;
          // Without why: "try again" would be said of the change, and that would add a third one
          const both = (how: string, then: string) => new ToolError(`This watch's alarms can't be edited, so a new one was added, but ${how}. The change is made: don't do it again. ${SETTINGS} Then ${then}.`);
          const quiet = current.on ? added : await account.request("changeAlarm", { alarmId: String(newId), status: status("off") });
          if (!took(quiet)) throw both(`it ${refused(quiet) ? "is" : "may be"} on, and the old one is still there, off`, "switch the new one off if it's on, and remove the old one");
          const removed = await account.request("removeAlarm", { alarmId: id });
          if (!took(removed)) throw both(`the old one ${refused(removed) ? "is still" : "may still be"} there`, "remove the old one if it's there");
          return removed;
        };
        return change("changes", edit, `Changed ${what}`);
      }),
  );

  server.registerTool(
    "xplora_safe_zone",
    {
      title: "Change a safe zone",
      description:
        "Adds, changes or removes a safe zone: a circle such as home or school whose name shows when the child is in it. Xplora alerts the user's phone when a child enters or leaves one. The centre is here: true for where the child's watch last was, or lat and lng from the user or a map; never guess them.",
      inputSchema: z.object({
        child: ChildName,
        action: z.enum(["add", "change", "remove"]),
        id: Id,
        name: z.string().trim().min(1).max(40).optional(),
        here: z.boolean().default(false).describe("The centre is the watch's last known position"),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        radiusMeters: z.int().min(SMALLEST_ZONE).max(5000).optional().describe(`${SMALLEST_ZONE} if left out when adding`),
        address: z.string().trim().max(200).optional(),
      }),
      annotations: WRITE,
    },
    ({ child, action, id, name, here, lat, lng, radiusMeters, address }) =>
      guarded(async () => {
        const c = await one(child, here);
        if (here ? lat !== undefined || lng !== undefined : (lat === undefined) !== (lng === undefined)) throw missing("Give both lat and lng, or here: true.");
        const last = here ? read.position(c.device["location"], [], "UTC", Date.now()) : undefined;
        if (last === null) throw missing(`${c.name}'s watch has no known position.`);
        const centre = last ?? (lat !== undefined && lng !== undefined ? { lat, lng } : undefined);
        const place = centre && { lat: String(centre.lat), lng: String(centre.lng) };
        const age = last ? ` (where the watch was ${last.minutesAgo} minutes ago, to within ${last.accuracyMeters ?? "an unknown number of"} meters)` : "";
        if (action === "add") {
          if (!name || !place) throw missing("Adding a safe zone needs a name and a centre.");
          const groupId = read.zoneGroup((await ask("zoneGroups")).data, name);
          if (!groupId) throw missing("Xplora gave no group to put a safe zone in.");
          const rad = radiusMeters ?? SMALLEST_ZONE;
          return change("changes", request("addSafeZone", { uid: c.uid, groupId, name, ...place, rad, address: address ?? last?.address ?? "" }), `Added for ${c.name}: ${name}, ${rad} meters around ${centre!.lat}, ${centre!.lng}${age}`);
        }
        const current = read.zones((await ask("safeZones", { uid: c.uid }, true)).data).find((s) => s.id === id);
        if (!id || !current) throw missing(`${c.name}'s watch has no safe zone with that id. Get the ids from xplora_watch_settings.`);
        const what = `${c.name}'s safe zone ${current.name}`;
        if (action === "remove") return change("changes", request("removeSafeZone", { zoneId: id }), `Removed ${what}`);
        const changes = { ...(name && { name }), ...place, ...(radiusMeters && { rad: radiusMeters }), ...(address !== undefined && { address }) };
        if (!Object.keys(changes).length) throw missing("Say what to change: name, centre, radiusMeters or address.");
        return change("changes", request("changeSafeZone", { zoneId: id, ...changes }), `Changed ${what}${age}`);
      }),
  );
}
