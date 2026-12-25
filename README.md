# xplora-mcp-app: an MCP server for Xplora kids' watches

Ask Claude, ChatGPT, Muse or another AI assistant where the kids are and what reaches their Xplora watches. It's an MCP server you run yourself, free, on your own computer or on Cloudflare, for any app that takes MCP servers.

Unofficial: not affiliated with Xplora. It uses the private API behind Xplora's own apps, which can change without notice. **Don't rely on it in an emergency.** SOS alerts reach you in the Xplora app, not here.

- *"Where are the kids?"*
- *"Who called my daughter's watch today, and did she answer?"*
- *"Tell her that dinner is at six."*
- *"Turn on school mode until three."*
- *"Tell me every school morning if a watch's battery is low."*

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

## Where to run it

Either way you need an Xplora account that is a guardian of the watches, and both ways do the same.

| | [On your own computer](#on-your-own-computer) | [On Cloudflare](#on-cloudflare), free |
| --- | --- | --- |
| Works with | assistants on that computer | any assistant, also on your phone and the web |
| Works while | the computer is on and awake | always |
| You need | [Node.js](https://nodejs.org) 22.18 or newer | a Cloudflare and a GitHub account |

## On your own computer

1. In a terminal, run `npx -y xplora-mcp-app setup`. A page opens in your browser. Choose a PIN, then log in to Xplora, with the same login as in the Xplora app. To change something later, run it again and enter your PIN.
2. Add the server to your assistant. In Claude Code: `claude mcp add xplora -- npx -y xplora-mcp-app`. In Claude Desktop and most others, add this to the file with your MCP servers (Claude Desktop: *Settings → Developer → Edit Config*):

   ```json
   { "mcpServers": { "xplora": { "command": "npx", "args": ["-y", "xplora-mcp-app"] } } }
   ```

3. Restart your assistant and ask: *"Where are the kids?"*

Never type your PIN or your Xplora password into a chat. They go only on the page that `setup` opens.

`npx -y xplora-mcp-app reset` forgets the PIN, the login and everything else. Use it when you forgot the PIN, then run `setup` again.

Good to know:

- **It runs in the background.** Your first assistant starts one small server for all of them. It ends 10 minutes after the last one closed, or later while it still has something to take off a watch.
- **School mode for now, and alarms that ring once, need this computer afterwards.** Xplora only knows weekly ones, so the server takes them off the watch when they're over. If the computer is asleep then, it does so on waking up. If it's off, or was restarted, it does so when an assistant next uses the server. Until then they come back every week at the same time. After a `reset`, or when you remove your Xplora login, remove them in the Xplora app yourself.
- **Everything is kept in the folder `.xplora-mcp-app`** in your home folder. The login is encrypted, but its key and the PIN are in the same folder. Whoever can read your files can use them, and that includes an assistant you allow to run commands.
- **Updates come by themselves.** `npx` gets the newest release when your assistant starts it. It takes over once you've restarted every assistant that uses the server. To stay on one version, write it out: `xplora-mcp-app@<version>`.
- **Links and pictures come from this computer.** Links to voice messages and videos open only there. The map can lack its background in apps that block pictures from your own computer; the positions still show.

## On Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this repository there and deploys from it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/xplora-mcp-app)

1. Click **Deploy to Cloudflare** and sign in. Connect GitHub when it asks, and tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a PIN only you know, at least 6 characters; longer is better. Leave everything else as it is, and click **Deploy**.
3. Open your server's address, `https://<name>.<you>.workers.dev`, choose your assistant and follow the steps.
4. Your assistant opens a page to connect. Enter your PIN, then log in to Xplora, with the same login as in the Xplora app. The next assistant needs only the PIN.
5. On your server's page, open **Settings**. If it lists **Updates** as off, open that and follow the steps.

Never type your PIN or your Xplora password into a chat. They go only on your server's own pages.

### Updates

Your copy checks for a new release of this repository every day, and Cloudflare redeploys your server when there is one. Your PIN, Xplora login and connected assistants stay. To update right away: your copy on GitHub → *Actions* → **Update xplora-mcp-app** → *Run workflow*.

This means whoever controls this repository can change the code that sees where your kids are, here and on your own computer. Turn updates on only if you trust it. Without them, your server stays as it is, also when Xplora changes something and it stops working.

## Privacy

- **What you connect can see your kids' locations and messages**, and so can the company that runs it. On Cloudflare, the connect page tells you each time what the app can do, and Settings lists connected assistants and disconnects them.
- Your Xplora login is encrypted, on your own computer or in your own Cloudflare account, and sent only to Xplora. The password itself isn't kept, but its hash is, and Xplora accepts that hash as a password.
- On Cloudflare, that login and the server's settings are stored and used only inside the EU. The Worker itself is set to run near Finland, but Cloudflare treats that as a wish, not a promise, and requests enter its network wherever your assistant is. The list of connected apps is in Cloudflare KV, which is worldwide; it holds nothing about the kids.
- On Cloudflare, the encryption key is by default stored in the same account. To keep it apart, set your own before you log in to Xplora: make one with `openssl rand -hex 32` and add it in Cloudflare as a secret named `TOKEN_ENCRYPTION_KEY`.
- The map's images come from [OpenStreetMap](https://www.openstreetmap.org), through your server. OpenStreetMap sees which squares of the map are asked for, so roughly which area, but not whose they are or the exact positions. On Cloudflare it doesn't see who's looking either; from your own computer, it and Xplora see your internet address. Apps that don't show the map don't load them.
- Nothing is logged, and positions and messages aren't stored: recent answers are only held in memory for a while, so the same question doesn't reach Xplora twice.
- **What you connect can also send messages and change the watches' settings.** The server doesn't ask for confirmation: that's up to the app. It stops at 20 messages and 20 changes an hour.

## Limits

Xplora blocks accounts that ask too often. This server does nothing by itself, except to end a temporary school mode or remove an alarm that has rung. Otherwise it asks Xplora only when an assistant does, and that can be a routine you've set up: every 30 minutes at most. It reuses its sign-in (about 35 days) and recent answers, and stops at 300 requests an hour and 8 sign-ins a day. If Xplora refuses your password it stops trying until you enter it again.

## Questions and answers

### Is there an MCP server for Xplora watches?

This is one. It's unofficial, and as of December 2026 we know of none from Xplora itself.

### How do I ask Claude or ChatGPT where my child is?

Set this server up once, add it to your assistant, and ask *"Where are the kids?"*. Claude Desktop and Claude Code can use it [on your own computer](#on-your-own-computer). For ChatGPT, Muse, and Claude on the web or your phone, run it [on Cloudflare](#on-cloudflare).

### What does it cost?

The server is free and open source, and Cloudflare's free plan is enough. Whether your assistant's plan lets you add your own MCP server is up to the company behind it.

### Does it tell me when something happens?

Not by itself. But an assistant that has routines can look regularly and tell you, for example, that a child got to school or that a battery is low. Don't rely on that for SOS: those alerts reach you in the Xplora app.

## Development

```sh
cp .dev.vars.example .dev.vars   # set OWNER_PIN
npm run dev                      # http://localhost:8787
npm run check && npm run lint && npm test
```

`npm run build:local` builds the command for your own computer. Run it with `node dist/local/index.js`, and set `XPLORA_MCP_APP_DIR` to a folder of its own to keep it away from your real data.

`npm run probe -- tools` (and `-- more` and `-- again`, for what 0.3 added) signs in to your real account once and records how it answers everything the tools ask, for the emulator in `test/`. It keeps counts and field types, never names, messages or positions, and asks before anything a watch would notice.

`npm run deploy` deploys from the command line, without a copy on GitHub. Set the PIN with `npx wrangler secret put OWNER_PIN`.

[docs/xplora-api.md](docs/xplora-api.md) lists what's known of Xplora's API, and [test/emulator](test/emulator/README.md) imitates it. Found a security problem? See [SECURITY.md](SECURITY.md).

## License

MIT. Xplora is a trademark of its owner.
