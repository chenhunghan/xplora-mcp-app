# xplora-mcp-app

Ask your AI assistant where the kids are and what reaches their Xplora watches. A remote MCP server you run yourself on Cloudflare's free plan, for Muse, Claude, ChatGPT and any other app that takes a remote MCP server with OAuth.

Unofficial: not affiliated with Xplora. It uses the private API behind Xplora's own apps, which can change without notice. **Don't rely on it in an emergency.** SOS alerts reach you in the Xplora app, not here.

## What your assistant can do

| Tool | What it does |
| --- | --- |
| `xplora_where` | Each child's last known position, how old it is, safe zone, battery, steps, and whether school mode is on |
| `xplora_locate_now` | Asks the watch for a fresh position; takes up to about 35 seconds |
| `xplora_location_history` | Where a child was on one day (Xplora keeps about 3) |
| `xplora_steps` | Steps on each of the last days |
| `xplora_messages` | Your chat with a child: texts, stickers, photos, voice, video |
| `xplora_open_media` | Opens a photo in the chat; voice and video as a 10-minute link |
| `xplora_notifications` | Calls (who called, answered or not), SOS, low battery, watch on or off |
| `xplora_watch_settings` | School mode and its hours, alarms, safe zones, contacts |

The first three also show a map in apps that support [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview).

These send something or change it. Whether your assistant asks you first is up to it and its settings:

| Tool | What it does |
| --- | --- |
| `xplora_send_message` | Sends a text or a sticker to a watch |
| `xplora_mark_read` | Marks a child's messages as read |
| `xplora_school_mode_now` | School mode from now until a time you say; ends by itself |
| `xplora_silent_time` | Adds, changes, switches or removes school mode's weekly hours |
| `xplora_alarm` | The same for alarms and reminders, weekly or once |
| `xplora_safe_zone` | Adds, changes or removes a safe zone |

Xplora only gives a parent's account its own chats. Messages between a child and other people can't be read.

## What you need

- An Xplora account that is a guardian of the watches.
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account.
- A free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this repository there and deploys from it.

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/xplora-mcp-app)

1. Click **Deploy to Cloudflare** and sign in. Connect GitHub when it asks, and tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a PIN only you know, at least 6 characters; longer is better. Leave everything else as it is, and click **Deploy**.
3. Open your server's address, `https://<name>.<you>.workers.dev`, and then **Setup**. Enter your PIN and your Xplora login.
4. If Setup says **Automatic updates are off**, open its link and click **Commit changes** in GitHub.
5. Add `https://<your server>/mcp` to your assistant, or paste the Muse prompt from your server's page into Muse. A page opens to connect: enter your PIN.

Never type your PIN or your Xplora password into a chat. They go only on your server's own pages.

## Updates

Your copy checks for a new release of this repository every day, and Cloudflare redeploys your server when there is one. Your PIN, Xplora login and connected assistants stay. To update right away: your copy on GitHub → *Actions* → **Update xplora-mcp-app** → *Run workflow*.

This means whoever controls this repository can change the code that sees where your kids are. Turn updates on only if you trust it. Without them, your server stays as it is, also when Xplora changes something and it stops working.

## Privacy

- **What you connect can see your kids' locations and messages**, and so can the company that runs it. The connect page says this each time. Setup lists connected apps and disconnects them.
- Your Xplora login is encrypted in your own Cloudflare account and sent only to Xplora. The password itself isn't kept, but its hash is, and Xplora accepts that hash as a password.
- That login and the server's settings are stored and used only inside the EU. The Worker itself is set to run near Finland, but Cloudflare treats that as a wish, not a promise, and requests enter its network wherever your assistant is. The list of connected apps is in Cloudflare KV, which is worldwide; it holds nothing about the kids.
- By default the encryption key is stored in the same Cloudflare account. To keep it apart, set your own before Setup: make one with `openssl rand -hex 32` and add it in Cloudflare as a secret named `TOKEN_ENCRYPTION_KEY`.
- The map's images come from [OpenStreetMap](https://www.openstreetmap.org), through your server. OpenStreetMap sees which squares of the map are asked for, so roughly which area, but not whose they are, who's looking, or the exact positions. Apps that don't show the map don't load them.
- Nothing is logged, and positions and messages aren't stored: recent answers are only held in memory for a while, so the same question doesn't reach Xplora twice.
- **What you connect can also send messages and change the watches' settings.** The server doesn't ask for confirmation: that's up to the app. It stops at 20 messages and 20 changes an hour.

## Limits

Xplora blocks accounts that ask too often. This server asks only when you do (except once, to end a temporary school mode or remove an alarm that has rung), reuses its sign-in (about 35 days) and recent answers, and stops at 300 requests an hour and 8 sign-ins a day. If Xplora refuses your password it stops trying until you enter it again.

## Development

```sh
cp .dev.vars.example .dev.vars   # set OWNER_PIN
npm run dev                      # http://localhost:8787
npm run check && npm run lint && npm test
```

`npm run probe -- tools` (and `-- more` and `-- again`, for what 0.3 added) signs in to your real account once and records how it answers everything the tools ask, for the emulator in `test/`. It keeps counts and field types, never names, messages or positions, and asks before anything a watch would notice.

`npm run deploy` deploys from the command line, without a copy on GitHub. Set the PIN with `npx wrangler secret put OWNER_PIN`.

[docs/xplora-api.md](docs/xplora-api.md) lists what's known of Xplora's API, and [test/emulator](test/emulator/README.md) imitates it. Found a security problem? See [SECURITY.md](SECURITY.md).

## License

MIT. Xplora is a trademark of its owner.
