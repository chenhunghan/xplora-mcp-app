/**
 * The made-up family. Two watches, because the real account's two answer
 * differently: an older one, and a newer one whose messages have other fields,
 * ids that aren't numbers, and no use for `offset`.
 */
export const PARENT = "parent";
const PARENT_NUMBER = "100200300";
const ICON = "https://files.example/icon";

export interface Entry {
  id: string;
  msgId: string;
  type: string;
  /** 1 read, 2 not */
  readFlag: 1 | 2;
  create: number;
  /** When it was marked read, in ms */
  markedAt?: number;
  sender: { id: string };
  receiver: { id: string };
  data: Record<string, unknown>;
}

export interface Fix {
  tm: number;
  lat: number;
  lng: number;
  locateType: "GPS" | "WIFI" | "CELL";
  addr: string | null;
}

export interface SilentTime {
  id: string;
  start: number;
  end: number;
  weekRepeat: string;
  description: string;
  status: "ENABLE" | "DISABLE";
}

export interface Kid {
  id: string;
  name: string;
  model: "older" | "newer";
  position: Fix;
  /** The name of the safe zone it's in */
  inZone: string;
  battery: number;
  steps: number;
  /** By day, "2026-12-21" */
  pastSteps: Record<string, number>;
  /** Whether it answers when it's asked where it is */
  reachable: boolean;
  history: Fix[];
  chats: Entry[];
  zones: { id: string; name: string; lat: string; lng: string; rad: number; address: string }[];
  silent: SilentTime[];
  alarms: { id: string; name: string; occurMin: number; start: number; weekRepeat: string; status: "ENABLE" | "DISABLE" }[];
  contacts: { id: string; name: string; countryPhoneNumber: string; phoneNumber: string; guardianType: "FIRST" | "SECOND" | "NONE" }[];
}

let lastId = 184_467_440_000;
const numericId = () => String((lastId += 7));

/** What every entry of an older watch carries, empty where it doesn't apply. */
export function olderChat(kid: Kid, type: string, create: number, content: Record<string, unknown> = {}, fromParent = false): Entry {
  const [from, to] = fromParent ? [PARENT, kid.id] : [kid.id, PARENT];
  return {
    id: `row-${numericId()}`,
    msgId: numericId(),
    type,
    readFlag: 1,
    create,
    sender: { id: from },
    receiver: { id: to },
    data: {
      tm: create,
      text: "",
      sender: fromParent ? PARENT_NUMBER : kid.id,
      duration: 0,
      file_key: "",
      icon_key: "",
      receiver: to,
      reciever: fromParent ? "" : PARENT_NUMBER,
      file_data: "",
      icon_data: "",
      emoticon_id: "",
      file_direct: "",
      icon_direct: ICON,
      sender_name: fromParent ? "Parent" : kid.name,
      receiver_name: fromParent ? kid.name : "Parent",
      thumbnail_key: "",
      thumbnail_data: "",
      thumbnail_direct: "",
      sender_icon: ICON,
      ...content,
    },
  };
}

/** What every entry of a newer watch carries; the rest only when it applies. */
function newerEntry(kid: Kid, type: string, create: number, content: Record<string, unknown>, readFlag: 1 | 2 = 1): Entry {
  const msgId = `msg-${numericId()}`;
  return {
    id: `row-${numericId()}`,
    msgId,
    type,
    readFlag,
    create,
    sender: { id: kid.id },
    receiver: { id: PARENT },
    data: {
      tm: create,
      text: `Sent: ${type.toLowerCase()}`,
      time: create,
      msg_id: msgId,
      sender: kid.id,
      msg_type: "chat",
      receiver: PARENT,
      sub_type: type.toLowerCase(),
      device_id: `watch-${kid.id}`,
      group_name: "family",
      sender_icon: ICON,
      sender_name: kid.name,
      receiver_name: "Parent",
      ...content,
    },
  };
}

/** An unanswered call, as the newer watch reports one. */
export function ringing(kid: Kid, create: number, childCalled: boolean): Entry {
  return newerEntry(kid, "CALL_LOG", create, { call_name: "Parent", call_time: create, call_type: childCalled ? 1 : 2, call_number: "0400000001", duration: 0, call_mode: 2, call_mode_detail: childCalled ? 50 : 21, icon_key: "", icon_data: "", icon_direct: ICON, sub_type: "", voip: 0 }, 2);
}

const PLACE = { poi: "Railway Square", city: "Helsinki", address: "Railway Square 1", province: "Uusimaa", country_code: "FI", country_name: "Finland" };
const NO_PLACE = { poi: "", city: "", address: "", province: "", country_code: "", country_name: "" };

export function family(now: number): { kids: Kid[]; feed: Entry[] } {
  const s = Math.floor(now / 1000);
  const DAY = 86_400;
  const aino: Kid = {
    id: "kid-1",
    name: "Aino",
    model: "older",
    position: { tm: s - 660, lat: 60.17, lng: 24.94, locateType: "CELL", addr: "" },
    inZone: "",
    battery: 71,
    steps: 4321,
    pastSteps: Object.fromEntries([1, 7, 40].map((back) => [new Date(now - back * 86_400_000).toISOString().slice(0, 10), 5000 + back])),
    reachable: true,
    history: [
      { tm: s - DAY, lat: 60.19, lng: 24.94, locateType: "WIFI", addr: "Home Street 1" },
      { tm: s - 3000, lat: 60.19, lng: 24.94, locateType: "WIFI", addr: "Home Street 1" },
      { tm: s - 660, lat: 60.17, lng: 24.94, locateType: "WIFI", addr: "School Road 2" },
    ],
    chats: [],
    zones: [],
    silent: [
      { id: "silent-1", start: 480, end: 840, weekRepeat: "0111110", description: "", status: "DISABLE" },
      { id: "silent-2", start: 1260, end: 420, weekRepeat: "1111111", description: "", status: "DISABLE" },
    ],
    alarms: [
      { id: "alarm-1", name: "Wake up", occurMin: 420, start: s - 90 * DAY, weekRepeat: "0111110", status: "ENABLE" },
      { id: "alarm-2", name: "Football", occurMin: 1020, start: s - 90 * DAY, weekRepeat: "0010000", status: "DISABLE" },
    ],
    contacts: [
      { id: "contact-1", name: "Parent", countryPhoneNumber: "358", phoneNumber: "400000001", guardianType: "FIRST" },
      { id: "contact-2", name: "Granny", countryPhoneNumber: "358", phoneNumber: "400000002", guardianType: "NONE" },
    ],
  };
  const eero: Kid = {
    ...structuredClone(aino),
    id: "kid-2",
    name: "Eero",
    model: "newer",
    position: { tm: s - 3840, lat: 60.2, lng: 24.94, locateType: "WIFI", addr: "" },
    battery: 18,
    steps: 800,
    history: [
      { tm: s - DAY - 1200, lat: 60.19, lng: 24.94, locateType: "WIFI", addr: null },
      { tm: s - DAY - 600, lat: 60.1902, lng: 24.94, locateType: "WIFI", addr: null },
      { tm: s - DAY, lat: 60.2, lng: 24.94, locateType: "WIFI", addr: null },
    ],
    silent: [{ id: "silent-3", start: 480, end: 840, weekRepeat: "0111110", description: "", status: "DISABLE" }],
    alarms: [],
    contacts: [
      { id: "contact-3", name: "Parent", countryPhoneNumber: "358", phoneNumber: "400000001", guardianType: "FIRST" },
      { id: "contact-4", name: "Other parent", countryPhoneNumber: "358", phoneNumber: "400000003", guardianType: "SECOND" },
      { id: "contact-5", name: "Granny", countryPhoneNumber: "358", phoneNumber: "400000002", guardianType: "NONE" },
    ],
  };
  aino.chats = [
    olderChat(aino, "EMOTICON", s - 120, { emoticon_id: "1007" }),
    olderChat(aino, "EMOTICON", s - 180, { emoticon_id: "1001" }),
    olderChat(aino, "EMOTICON", s - 240, { emoticon_id: "1014" }, true),
    olderChat(aino, "IMAGE", s - 300, { file_direct: "https://files.example/photo", thumbnail_direct: "https://files.example/thumb" }),
  ];
  eero.chats = [
    newerEntry(eero, "SHORT_VIDEO", s - 60, { duration: 9, cover_key: "cover", video_key: "video" }, 2),
    newerEntry(eero, "IMAGE", s - 90, { file_key: "file", image_key: "image" }, 2),
    newerEntry(eero, "VOICE", s - 600, { duration: 4, file_key: "file", voice_key: "voice" }),
    newerEntry(eero, "TEXT", s - 700, { text: "Can I go to Leo's?", fcm_body_text: "Can I go to Leo's?" }),
    newerEntry(eero, "EMOTICON", s - 800, { emoticon_id: "1015" }),
  ];

  const older = (type: string, create: number, content: Record<string, unknown>, drop: string[]) => {
    const e = olderChat(aino, type, create, content);
    for (const key of drop) delete e.data[key];
    return e;
  };
  const FILES = ["file_key", "file_data", "file_direct", "thumbnail_key", "thumbnail_data", "thumbnail_direct", "emoticon_id"];
  const call = (who: string, type: 1 | 2, duration: number) => ({ call_name: who, call_time: s, call_type: type, call_number: "0400000002", duration });
  const calls = { icon_key: "", icon_data: "", icon_direct: ICON, sub_type: "", voip: 0 };
  const where = { lat: 60.2, lng: 24.94, radius: 40, battery: 12, locate_type: "WIFI" };
  const status = { title: "Watch", content: "Watch status" };
  return {
    kids: [aino, eero],
    feed: [
      older("SOS", s - 300, { lat: 60.17, lng: 24.94, radius: 40, battery: 44, locate_type: "GPS", icon_direct: "", device_id: "watch-kid-1", ...PLACE }, [...FILES, "duration"]),
      newerEntry(eero, "CALL_LOG", s - 600, { ...call("Granny", 1, 0), ...calls, call_mode: 2, call_mode_detail: 50 }, 2),
      older("CALL_LOG", s - 900, call("Granny", 2, 75), FILES),
      older("CALL_LOG", s - 1000, call("Parent", 1, 31), FILES),
      newerEntry(eero, "CALL_LOG", s - 1100, { ...call("Parent", 2, 12), ...calls, call_mode: 0, call_mode_detail: 1 }),
      newerEntry(eero, "LOW_POWER", s - 1200, { battery: 12, is_charging: false, icon_key: "", icon_data: "", icon_direct: ICON, sub_type: "" }),
      newerEntry(eero, "POWER_ON", s - 5000, { text: "Eero's watch is on", ...where, ...NO_PLACE, ...status }),
      newerEntry(eero, "POWER_OFF", s - 9000, { text: "Eero's watch is off", ...where, ...NO_PLACE, ...status }),
      older("POWER_ON", s - 9500, { text: "Aino's watch is on" }, []),
    ],
  };
}
