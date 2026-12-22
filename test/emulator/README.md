# The Xplora emulator

Answers every request this server can make, for a made-up family. The end-to-end test runs the deployable Worker against it. Anything else is refused.

`test/emulator.test.ts` puts the same questions to it as `npm run probe -- tools` puts to the real Xplora, and expects the same answers as in `observed.json`: fields, kinds of values, error codes, order. `facts.ts` says how to renew that file. It holds no names, messages, positions or counts.

## Seen on a real account, 2026-12-22

- Two kinds of watch. The newer one's messages have other fields, and ids that aren't numbers.
- `readFlag` 2 is unread and 1 is read: the number of 2s matched the unread count on both watches. The community clients say otherwise.
- `offset` works on the older watch's chat. On the newer one, 2 messages after skipping 1 weren't the second and third.
- A refused token: HTTP 200, `E000004`, and the field is null.
- A field that doesn't exist, or a request for the schema: HTTP 400, `E000001`. A missing or wrong variable: HTTP 200, `E000001`, no data.
- A message that doesn't exist: `E100008`. A child that doesn't exist: an empty list, no error.
- Changing one field of a silent time keeps the others. Changing, switching and removing answer with a number, adding with the new entry, and sending with the message's id.
- A watch asked where it is had a new position 10 seconds later.
- The app calls silent times school mode. With all of them switched off, it showed school mode as off.
- `weekRepeat` starts on Sunday: read that way, the days were the app's.
- Reading chats and opening media leaves the unread count alone.
- Unanswered calls had `call_mode` 2, `call_mode_detail` 50, duration 0 and `call_type` 1.

## Assumed

- What the newer watch does with `offset`: here it ignores it.
- Which `call_type` means the child called. The tools don't say who called until that's known.
- What stickers look like (from community clients).
- Safe zones: the real account has none, so the fields are the community's.
- Audio files other than voice messages.
- The number changes answer with (1 here), and what a change to something that doesn't exist answers.
- A wrong password, a blocked account and a retired app key all give `E000004` (community; not tried on purpose).
- That history goes back about 3 days. 30 days back was empty.
