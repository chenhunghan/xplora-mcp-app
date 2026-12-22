# Xplora's API, as far as it's known

128 operations: 46 queries and 82 mutations. This is everything in the public projects found on GitHub on 2026-12-22, and it isn't complete. Nearly all of it is in two related projects that share one list, which came from an older version of the app, so what newer apps added is missing.

Xplora doesn't publish a list, and its server refuses to give one (it answers the standard schema request with HTTP 400, `E000001`). The way to find more is to watch what the phone app sends while you use a feature.

Most of the 97 operations this server doesn't use have never been tried here.

## Used by this server (31)

- `addAlarm(uid: String!, name: String, occurMin: Int!, start: Int!, end: Int, weekRepeat: String!, description: String, extra: JSON, timeZone: String)`
- `addSafeZone(uid: String!, groupId: String!, name: String!, lat: String!, lng: String!, rad: Int!, address: String!)`
- `addSilentTime(uid: String!, start: Int!, end: Int!, weekRepeat: String!, description: String, extra: JSON)`
- `modifyAlarm(alarmId: String!, name: String, occurMin: Int, start: Int, end: Int, weekRepeat: String, description: String, status: NormalStatus, extra: JSON, timeZone: String)`
- `modifySafeZone(zoneId: String!, groupId: String, name: String, lat: String, lng: String, rad: Int, address: String, description: String, extra: JSON)`
- `modifySilentTime(silentId: String!, start: Int, end: Int, weekRepeat: String, description: String, extra: JSON)`
- `removeAlarm(alarmId: String!)`
- `removeSafeZone(zoneId: String!)`
- `removeSilentTime(silentId: String!)`
- `sendChatEmoticon(uid: String!, emoticonId: ChatEmoticonType!)`
- `sendChatText(uid: String!, text: String!)`
- `setEnableSilentTime(silentId: String!, status: NormalStatus!)`
- `setReadChatMsg(uid: String!, msgId: String, id: String)`
- `signInWithEmailOrPhone(countryPhoneNumber: String, phoneNumber: String, password: String!, emailAddress: String, client: ClientType!, userLang: String!, timeZone: String!)`
- `alarms(uid: String!)`
- `askWatchLocate(uid: String!)`
- `chatsNew(uid: String!, msgId: String, offset: Int, limit: Int, isNew: Boolean)`
- `checkEmailOrPhoneExist(type: UserContactType!, email: String, countryCode: String, phoneNumber: String)`
- `contacts(uid: String, watchId: String)`
- `deviceList`
- `fetchChatImage(uid: String!, msgId: String!)`
- `fetchChatMp3(uid: String!, msgId: String!)`
- `fetchChatShortVideo(uid: String!, msgId: String!)`
- `fetchChatShortVideoCover(uid: String!, msgId: String!)`
- `fetchChatVoice(uid: String!, msgId: String!)`
- `locHistory(uid: String!, date: Int, tz: String, limit: Int!)`
- `notifications(uid: String, msgId: String, offset: Int, limit: Int)`
- `safeZoneGroups(status: NormalStatus)`
- `safeZones(uid: String!)`
- `silentTimes(uid: String!)`
- `userSteps(uid: String!, watchId: String!, tz: String, date: Int!)`

## Reads, not used

`startTrackingWatch` makes the watch report its position constantly, which drains it.

- `avatars(id: String)`
- `blogLinks(linkId: String)`
- `campaignUserProfiles`
- `campaigns(id: String, categoryId: String)`
- `cardGroups(isCampaign: Boolean!)`
- `checkWatchByQrCode(qrCode: String)`
- `coinHistory(uid: String!, tz: String, date: Int!, start: Int, end: Int, type: [CoinHistoryType], offset: Int, limit: Int)`
- `conv360IDToO2OID(qid: String, deviceId: String)`
- `countries`
- `dynamicCards`
- `endTrackingWatch(uid: String!)`
- `followRequestWatchCount`
- `getAppVersion`
- `getReviewStatus(uid: String!)`
- `getWatchState(qrCode: String!, qrt: String!, qrc: String!)`
- `getWiFis(uid: String!)`
- `isSubscribedCampaign(id: String!, uid: String!)`
- `ranks(campaignId: String!)`
- `readMyInfo`
- `reminders(uid: String!)`
- `startTrackingWatch(uid: String!)`
- `staticCards`
- `subscribedCampaign(uid: String!, needDetail: Boolean!)`
- `trackWatch(uid: String!)`
- `unReadChatMsgCount(uid: String!)`
- `watchGroups(id: String)`
- `watchImei(imei: String, qrCode: String, deviceKey: String)`
- `watchLastLocate(uid: String!)`
- `watches(uid: String)`

## Changes, not used

- `addAlarmReminder(uid: String!, occurMin: Int!, start: Int!, end: Int, weekRepeat: String!, threshold: Int!, hour: Int!, minute: Int!, interval: Int!, extra: JSON)`
- `addAvatar(fileId: String!, name: String, listOrder: Int)`
- `addContact(uid: String!, contactName: String, countryPhoneNumber: String, phoneNumber: String, fileId: String)`
- `addStep(stepCount: Int)`
- `addWatchGroup(name: String!, extra: JSON, description: String)`
- `addWiFi(uid: String!, ssid: String!, name: String, password: String)`
- `deleteAlert(rid: String!)`
- `deleteMsg(uid: String!, msgId: String!)`
- `modifyAlert(uid: String!, remind: YesOrNo!)`
- `modifyAvatar(id: String!, fileId: String, name: String, listOrder: Int)`
- `modifyCampaignUserProfile(uid: String, name: String, avatarId: String, profileId: String, userName: String, userProfileId: String, birthday: Int, birthStr: String, gender: Gender, height: String, weight: String)`
- `modifyContact(contactId: String!, contactName: String, fileId: String, isAdmin: Boolean)`
- `modifyWatchGroup(id: String, name: String!, extra: JSON, description: String, status: NormalStatus)`
- `modifyWiFi(wifiId: String!, name: String, password: String)`
- `reboot(uid: String!)`
- `refreshToken(uid: String!, refreshToken: String!)`
- `removeAlarmReminder(reminderId: String!)`
- `removeAvatar(id: String!)`
- `removeContact(contactId: String!)`
- `removeWiFi(wifiId: String!)`
- `sendChatImage(uid: String!, format: String!, hash: String!, hashBody: String!, tm: String)`
- `sendChatMp3(uid: String!, fileName: String!, duration: Int, hash: String, hashBody: String!, tm: String)`
- `sendChatMsg(body: String, duration: Int, emoticonId: ChatEmoticonType, fileName: String, format: String, text: String, tm: String, type: ChatType!, uid: String!)`
- `sendChatVoice(uid: String!, duration: Int!, hash: String!, hashBody: String!, tm: String)`
- `setUserSetting(uid: String!, actionKey: String!, enabled: Boolean!)`
- `submitIncorrectLocationData(uid: String!, lat: String!, lng: String!, timestamp: String!)`
- `subscribeCampaign(id: String!, uid: String!, avatarId: String, fileId: String, name: String, gender: Gender, weight: String, height: String, birth: Int, birthStr: String)`
- `unsubscribeCampaign(id: String!, uid: String!)`
- `updateAlarmReminder(reminderId: String!, occurMin: Int, start: Int, end: Int, weekRepeat: String, threshold: Int, hour: Int, minute: Int, interval: Int, status: NormalStatus, extra: JSON)`
- `updateUserFeedback(uid: String!, review: String!)`
- `updateUserSelection(uid: String!, selection: Int!)`
- `upsertCampaignUserProfile(uid: String!, name: String, avatarId: String, profileId: String, userName: String, userProfileId: String, birthday: Int, gender: Gender, height: String, weight: String)`
- `userUnitSettings(uid: String!, unit_setting: Int!)`

## Never call these

They can delete the account, unpair, reset or switch off a watch, sign the phone out, take over its push messages, send codes or spend coins.

- `confirmWatch(deviceId: String!, qid: String!)`
- `connect360`
- `createBTWatch(qrCode: String!, qrt: String!, qrc: String!)`
- `createWatch(countryCode: String!, phoneNumber: String!, qrCode: String!, qrt: String!, qrc: String!)`
- `deleteAccount(password: String!)`
- `denyWatch(deviceId: String!, requestId: String!)`
- `expireToken`
- `issueCode(purpose: VerificationType!, countryCode: String!, phoneNumber: String!, emailAddress: String)`
- `issueCodeByCall(phoneNumber: String, countryCode: String)`
- `issueCodeWithEmail(purpose: VerificationType!, emailAddress: String!)`
- `issueEmailCode(purpose: EmailAndPhoneVerificationType!, email: String, previousToken: String)`
- `issueEmailOrPhoneCode(purpose: EmailAndPhoneVerificationTypeV2!, type: UserContactType!, email: String, phoneNumber: String, countryCode: String, previousToken: String, lang: String)`
- `issueToken(countryPhoneNumber: String!, phoneNumber: String!, password: String!, userLang: String!, timeZone: String!)`
- `removeWatch(uid: String!)`
- `removeWatchGroup(id: String)`
- `resetBTWatch(uid: String!)`
- `resetPassword(countryPhoneNumber: String!, phoneNumber: String!, verifyCode: String!, password: String!)`
- `resetPasswordWithEmail(emailAddress: String!, verifyCode: String!, password: String!)`
- `resetPasswordWithEmailOrPhone(countryPhoneNumber: String, phoneNumber: String, verifyCode: String!, password: String!, verificationToken: String!, emailAddress: String)`
- `resetPasswordWithEmailOrPhoneV2(countryPhoneNumber: String, phoneNumber: String, verifyCode: String!, password: String!, verificationToken: String!, emailAddress: String)`
- `resetWatch(uid: String!)`
- `setFCMToken(clientId: String!, fcmToken: String!, manufacturer: String, brand: String, model: String, osVer: String, userLang: String!, timeZone: String)`
- `setWatchInfo(uid: String, name: String, qr: String, phoneNumber: String, countryCode: String)`
- `shutDown(uid: String!)`
- `signUp(countryPhoneCode: String!, phoneNumber: String!, password: String!, confirmCode: String!, name: String, emailAddress: String, profileId: String, userLang: String!, timeZone: String)`
- `signUpWithEmail(countryPhoneCode: String!, phoneNumber: String!, password: String!, name: String!, emailAddress: String!, emailVerificationCode: String!, verificationToken: String!)`
- `signUpWithEmailAndPhone(countryPhoneCode: String!, phoneNumber: String!, password: String!, name: String!, emailAddress: String!, phoneVerificationCode: String!, emailVerificationCode: String!, verificationToken: String!)`
- `signUpWithEmailAndPhoneV2(countryPhoneCode: String!, phoneNumber: String!, password: String!, name: String!, emailAddress: String!, emailConsent: Int)`
- `ssoMicrosoft(accessToken: String!, countryCode: String, phoneNumber: String, verificationToken: String, verifyCode: String)`
- `transferCoin(src: String!, dest: String!, coin: Int!)`
- `updateMyInfo(name: String, emailAddress: String, birthday: Int, birthStr: String, gender: Gender, height: String, weight: String, profileId: String, oldPassword: String, newPassword: String, address1: String, address2: String, city: String, postCode: String, countryCode: String, emailVerificationCode: String, verificationToken: String, emailConsent: Int)`
- `updateMyInfoV2(emailAddress: String, type: UserUpdateType!, countryCode: String, phoneNumber: String, emailConsent: Int)`
- `updateWatch(uid: String!, countryCode: String, phoneNumber: String)`
- `verifyCaptcha(captchaString: String!, type: String!)`
- `verifyEmailOrPhoneCode(type: UserContactType!, email: String, phoneNumber: String, countryCode: String, verifyCode: String!, verificationToken: String!)`
