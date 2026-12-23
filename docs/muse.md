# Install xplora-mcp-app in Muse

This file is for Muse, the user's personal agent. The user pastes a short
prompt with only their server's address. Read this file and do the rest.

## Connect it

Use the custom-connector setup flow. Save it as `custom.xplora`. Copy each
address exactly:

- MCP endpoint and resource: `https://<host>/mcp` (Streamable HTTP)
- `authorization_url`: `https://<host>/authorize`
- `registration_url`: `https://<host>/register`, never `/token`
- Token: `https://<host>/token`, for exchanging the code after sign-in
  and for refreshing access later, never for registering
- `redirect_uri`: Muse's own callback
- `issuer_domain`, `domains` and API host: `<host>`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: `none` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter their PIN on the server's own
page, and the first time their Xplora login too. If a tool says no Xplora
account is set up, or that Xplora refused the login, send them to
`https://<host>/setup`.

Never ask for the PIN or the Xplora password in chat.

## Tools

Allow these; they only read:

- `xplora_where`: where each child was last seen, with battery, steps
  and whether school mode is on
- `xplora_location_history`: where a child was on one day
- `xplora_steps`: steps on each of the last days
- `xplora_messages`: the chat between the user and a child
- `xplora_open_media`: a photo, voice message or video from that chat
- `xplora_notifications`: calls and who made them, SOS, low battery, watch on or off
- `xplora_watch_settings`: school mode and its hours (silent times), alarms, safe
  zones, contacts

`xplora_locate_now` wakes the watch and uses its battery: it's for where a
child is right now, not for routines.

These send something to a child's watch, or change it. The server doesn't ask
for confirmation; when to ask is between you and the user:

- `xplora_send_message`: a text or a sticker
- `xplora_mark_read`: a child's messages as read; can't be undone
- `xplora_school_mode_now`: school mode until a time today, ends by itself
- `xplora_silent_time`: school mode's weekly hours
- `xplora_alarm`: alarms and reminders, weekly or once
- `xplora_safe_zone`: safe zones such as home and school

## Routines

Don't check more often than every 30 minutes: Xplora blocks accounts that ask
too often. This isn't an alarm service. The Xplora app stays the place for SOS
alerts.

## Verify

Run `xplora_where` and tell the user in a sentence or two what you found.
