# The Xplora emulator

Answers every request this server can make, for a made-up family. The end-to-end test runs the deployable Worker against it. Anything else is refused.

`test/emulator.test.ts` puts the same questions to it as `npm run probe -- tools` puts to the real Xplora, and expects the same answers as in `observed.json`: fields, kinds of values, error codes, order. The same goes for `-- more` and `-- again`, with `observed-more.json` and `observed-again.json`. `facts.ts` says how to renew that file. It holds no names, messages, positions or counts.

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
- `call_type` 1 is a call the child made and 2 one the child got, seen by ringing the newer watch and from it. Unanswered, both had `call_mode` 2 and duration 0, and `call_mode_detail` 50 and 21. The child is the sender of both.
- Steps go back at least 40 days. `day` of today is the watch's own count.
- A silent time can go past midnight: 23:58 to 00:02 was kept as given.
- An alarm's time is `occurMin`. Its `start` is when it was added, whatever was sent. On the newer watch any field can be changed alone. The older one answers `E100000` to every change of time, days or name and stays as it was. Switching off and removing work on both.
- Marking a message read leaves the others alone. The watch's unread count hadn't fallen right after.
- Sticker numbers in use were all within 1001 to 1024.
- Safe zones: 300 meters is the smallest. Adding one of 200, or making one that small, gives `E000001` and changes nothing. One field can be changed alone, and the first of the 6 groups works for any name. What's given comes back as it was.
- Adding a zone of 300 meters to the older watch right after removing one: `E200011`, nothing added. Making one of 500 into 300 worked there a moment before.
- Steps are listed by day (31 days), month and hour, with keys like 2026-12-21, 2026-12 and 2026-12-21T09.

## Assumed

- What the newer watch does with `offset`: here it ignores it.
- That the older watch means the same by `call_type`.
- What stickers look like (from community clients).
- That a child of another account gets the same empty list as one that doesn't exist.
- Who sends an SOS: here the child.
- That an account without calls or alerts gets an empty list. If it gets none at all, the server says that it doesn't know.
- That Xplora takes silent times that overlap (here it does), and that the watch is silent while any of them is on.
- That `E200011` means "too soon after another change" (a minute here).
- How long the unread count lags (a minute here).
- Audio files other than voice messages.
- The number changes answer with (1 here), and what a change to something that doesn't exist answers.
- A wrong password, a blocked account and a retired app key all give `E000004` (community; not tried on purpose).
- That history goes back about 3 days. 30 days back was empty.
