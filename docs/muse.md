# Install xplora-mcp-app in Muse

This file is for Muse, the user's personal agent. The user pastes a short
prompt with only their server's address. Read this file and do the rest.

## Connect it

Use the custom-connector setup flow. Save it as `custom.xplora`. Copy each
address exactly:

- MCP endpoint and resource: `https://<host>/mcp` (Streamable HTTP)
- `authorization_url`: `https://<host>/authorize`
- `registration_url`: `https://<host>/register`, never `/token`
- Token: `https://<host>/token`, only for exchanging the code after sign-in
- `redirect_uri`: Muse's own callback
- `issuer_domain`, `domains` and API host: `<host>`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: `none` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter their PIN on the server's own
page. If a tool says no Xplora account is set up, send them to
`https://<host>/setup`.

Never ask for the PIN or the Xplora password in chat.

## Tools

Allow these; they only read:

- `xplora_where`: where each child was last seen, with battery, steps
  and whether school mode is on
- `xplora_location_history`: where a child was on one day
- `xplora_messages`: the chat between the user and a child
- `xplora_open_media`: a photo, voice message or video from that chat
- `xplora_notifications`: calls, SOS, low battery, watch on or off
- `xplora_watch_settings`: school mode and its hours (silent times), alarms, safe
  zones, contacts

`xplora_locate_now` wakes the watch and uses its battery. Allow it if the user
agrees, use it only when they ask where a child is right now, and never in a
routine.

Never allow-list `xplora_send_message` or `xplora_silent_time`: they send a
message to a child's watch, or change when it can be used. Ask the user each
time, showing the child and the exact text or times.

Both are refused until the user turns them on at `https://<host>/setup`, which
they can do at any time. So once the user has agreed to a call, make it, and
say it's turned off only if the answer to that call says so.

## Routines

Don't check more often than every 30 minutes: Xplora blocks accounts that ask
too often. This isn't an alarm service. The Xplora app stays the place for SOS
alerts.

## Verify

Run `xplora_where` and tell the user in a sentence or two what you found.
