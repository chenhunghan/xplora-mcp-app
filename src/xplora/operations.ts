/** The only things this server asks Xplora. `uid` is a child's user id. */
interface Operation {
  /** The GraphQL operation's name */
  name: string;
  /** The field that carries the answer */
  field: string;
  query: string;
  /** Reads: how long an answer is reused */
  freshMs?: number;
  /** Changes something, or makes the watch do something: cached answers are dropped after it */
  acts?: boolean;
}

const MIN = 60_000;
const ENTRIES = "list { id msgId type readFlag create sender { id } receiver { id } data }";
const media = (name: string): Operation => ({
  name,
  field: name.charAt(0).toLowerCase() + name.slice(1),
  query: `query ${name}($uid: String!, $msgId: String!) { ${name.charAt(0).toLowerCase() + name.slice(1)}(uid: $uid, msgId: $msgId) }`,
  // Megabytes each: not worth holding in memory
  freshMs: 0,
});

export const OPERATIONS = {
  devices: {
    name: "deviceList",
    field: "deviceList",
    query: `query deviceList { deviceList { id name onlineStatus battery unreadChatMessageCount stepsInfo { todaysSteps } user { id name } location { tm lat lng rad locateType addr isInSafeZone safeZoneLabel battery isCharging } } }`,
    freshMs: MIN,
  },
  askLocation: {
    name: "askWatchLocate",
    field: "askWatchLocate",
    query: "query askWatchLocate($uid: String!) { askWatchLocate(uid: $uid) }",
    acts: true,
  },
  history: {
    name: "LocHistory",
    field: "locHistory",
    query: "query LocHistory($uid: String!, $date: Int, $tz: String, $limit: Int!) { locHistory(uid: $uid, date: $date, tz: $tz, limit: $limit) { list { tm lat lng rad locateType addr } } }",
    freshMs: 5 * MIN,
  },
  chats: {
    name: "Chats",
    field: "chatsNew",
    query: `query Chats($uid: String!, $msgId: String, $offset: Int, $limit: Int) { chatsNew(uid: $uid, msgId: $msgId, offset: $offset, limit: $limit) { remainingMsgs ${ENTRIES} } }`,
    freshMs: MIN / 2,
  },
  notifications: {
    name: "notifications",
    field: "notifications",
    query: `query notifications($uid: String, $msgId: String, $offset: Int, $limit: Int) { notifications(uid: $uid, msgId: $msgId, offset: $offset, limit: $limit) { ${ENTRIES} } }`,
    freshMs: MIN / 2,
  },
  safeZones: {
    name: "SafeZones",
    field: "safeZones",
    query: "query SafeZones($uid: String!) { safeZones(uid: $uid) { id name lat lng rad address } }",
    freshMs: 60 * MIN,
  },
  silentTimes: {
    name: "SlientTimes",
    field: "silentTimes",
    query: "query SlientTimes($uid: String!) { silentTimes(uid: $uid) { id start end weekRepeat description status } }",
    freshMs: 5 * MIN,
  },
  alarms: {
    name: "Alarms",
    field: "alarms",
    query: "query Alarms($uid: String!) { alarms(uid: $uid) { id name occurMin start weekRepeat status } }",
    freshMs: 5 * MIN,
  },
  contacts: {
    name: "contacts",
    field: "contacts",
    query: "query contacts($uid: String) { contacts(uid: $uid) { contacts { id name countryPhoneNumber phoneNumber guardianType } } }",
    freshMs: 5 * MIN,
  },
  image: media("FetchChatImage"),
  voice: media("FetchChatVoice"),
  mp3: media("FetchChatMp3"),
  video: media("FetchChatShortVideo"),
  videoCover: media("FetchChatShortVideoCover"),
  sendText: {
    name: "SendChatText",
    field: "sendChatText",
    query: "mutation SendChatText($uid: String!, $text: String!) { sendChatText(uid: $uid, text: $text) }",
    acts: true,
  },
  addSilentTime: {
    name: "AddSilentTime",
    field: "addSilentTime",
    query:
      "mutation AddSilentTime($uid: String!, $start: Int!, $end: Int!, $weekRepeat: String!, $description: String) { addSilentTime(uid: $uid, start: $start, end: $end, weekRepeat: $weekRepeat, description: $description) { id } }",
    acts: true,
  },
  changeSilentTime: {
    name: "ModifySilentTime",
    field: "modifySilentTime",
    query:
      "mutation ModifySilentTime($silentId: String!, $start: Int, $end: Int, $weekRepeat: String) { modifySilentTime(silentId: $silentId, start: $start, end: $end, weekRepeat: $weekRepeat) }",
    acts: true,
  },
  switchSilentTime: {
    name: "SetEnableSilentTime",
    field: "setEnableSilentTime",
    query: "mutation SetEnableSilentTime($silentId: String!, $status: NormalStatus!) { setEnableSilentTime(silentId: $silentId, status: $status) }",
    acts: true,
  },
  removeSilentTime: {
    name: "RemoveSilentTime",
    field: "removeSilentTime",
    query: "mutation RemoveSilentTime($silentId: String!) { removeSilentTime(silentId: $silentId) }",
    acts: true,
  },
} satisfies Record<string, Operation>;

export type OperationName = keyof typeof OPERATIONS;

export function operation(name: OperationName): Operation {
  return OPERATIONS[name];
}
