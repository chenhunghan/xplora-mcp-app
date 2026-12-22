/**
 * The part of Xplora's API this server uses, as a schema. Arguments come from
 * the community clients, field types from what a real account answered.
 * Anything not in here is refused, so the server can't start using something
 * nobody has looked at.
 */
export const SCHEMA = `
scalar JSON
enum ClientType { APP WEB }
enum UserContactType { EMAIL PHONE }
enum NormalStatus { ENABLE DISABLE }
enum ChatEmoticonType { M1001 M1002 M1003 M1004 M1005 M1006 M1007 M1008 M1009 M1010 M1011 M1012 M1013 M1014 M1015 M1016 M1017 M1018 M1019 M1020 M1021 M1022 M1023 M1024 }

type Query {
  checkEmailOrPhoneExist(type: UserContactType!, email: String, countryCode: String, phoneNumber: String): Boolean
  deviceList: [Watch]
  askWatchLocate(uid: String!): Boolean
  locHistory(uid: String!, date: Int, tz: String, limit: Int!): LocationList
  chatsNew(uid: String!, msgId: String, offset: Int, limit: Int, isNew: Boolean): ChatList
  notifications(uid: String, msgId: String, offset: Int, limit: Int): ChatList
  safeZones(uid: String!): [SafeZone]
  safeZoneGroups(status: NormalStatus): [SafeZoneGroup]
  silentTimes(uid: String!): [SilentTime]
  reminders(uid: String!): [Reminder]
  userSteps(uid: String!, tz: String, date: Int!): UserStep
  alarms(uid: String!): [Alarm]
  contacts(uid: String, watchId: String): ContactList
  fetchChatImage(uid: String!, msgId: String!): String
  fetchChatVoice(uid: String!, msgId: String!): String
  fetchChatMp3(uid: String!, msgId: String!): String
  fetchChatShortVideo(uid: String!, msgId: String!): String
  fetchChatShortVideoCover(uid: String!, msgId: String!): String
}

type Mutation {
  signInWithEmailOrPhone(countryPhoneNumber: String, phoneNumber: String, password: String!, emailAddress: String, client: ClientType!, userLang: String!, timeZone: String!): Session
  sendChatText(uid: String!, text: String!): String
  sendChatEmoticon(uid: String!, emoticonId: ChatEmoticonType!): String
  setReadChatMsg(uid: String!, msgId: String, id: String): Int
  addSafeZone(uid: String!, groupId: String!, name: String!, lat: String!, lng: String!, rad: Int!, address: String!): SafeZone
  modifySafeZone(zoneId: String!, groupId: String, name: String, lat: String, lng: String, rad: Int, address: String, description: String, extra: JSON): Int
  removeSafeZone(zoneId: String!): Int
  addAlarm(uid: String!, name: String, occurMin: Int!, start: Int!, end: Int, weekRepeat: String!, description: String, extra: JSON, timeZone: String): Alarm
  modifyAlarm(alarmId: String!, name: String, occurMin: Int, start: Int, end: Int, weekRepeat: String, description: String, status: NormalStatus, extra: JSON, timeZone: String): Int
  removeAlarm(alarmId: String!): Int
  addSilentTime(uid: String!, start: Int!, end: Int!, weekRepeat: String!, description: String, extra: JSON): SilentTime
  modifySilentTime(silentId: String!, start: Int, end: Int, weekRepeat: String, description: String, extra: JSON): Int
  setEnableSilentTime(silentId: String!, status: NormalStatus!): Int
  removeSilentTime(silentId: String!): Int
}

type Session { id: String token: String refreshToken: String issueDate: String expireDate: String valid: Boolean user: User w360: W360 }
type W360 { token: String secret: String }
type User { id: String name: String }
type Steps { todaysSteps: Int dailyStepsGoal: Int totalSteps: Int }
type Location { tm: Int lat: String lng: String rad: Int locateType: String addr: String isInSafeZone: Boolean safeZoneLabel: String battery: Int isCharging: Boolean step: Int }
type Watch { id: String name: String guardianType: String onlineStatus: String osName: String battery: Int batteryTm: Int unreadChatMessageCount: Int stepsInfo: Steps user: User location: Location }
type HistoryLocation { tm: Int lat: String lng: String rad: Int locateType: String addr: String }
type LocationList { list: [HistoryLocation] }
type Chat { id: String msgId: String type: String readFlag: Int create: Int sender: User receiver: User data: JSON }
type ChatList { remainingMsgs: Int list: [Chat] }
type SafeZone { id: String name: String lat: String lng: String rad: Int address: String }
type SafeZoneGroup { id: String name: String status: String }
type Reminder { id: String start: Int end: Int weekRepeat: String occurMin: Int status: String }
type StepItem { key: String step: Int }
type UserStep { day: Int daySteps: [StepItem] monthSteps: [StepItem] timeSteps: [StepItem] }
type SilentTime { id: String start: Int end: Int weekRepeat: String description: String status: String }
type Alarm { id: String name: String occurMin: Int start: Int weekRepeat: String status: String }
type Contact { id: String name: String countryPhoneNumber: String phoneNumber: String guardianType: String }
type ContactList { contacts: [Contact] }
`;
