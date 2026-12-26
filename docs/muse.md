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

Ask the server for its tools: this file doesn't name them, because updates add
and change them. Each tool's description and annotations say what it does and
whether it only reads.

Asking a watch for its position now wakes it and uses its battery. Where it was
last seen is enough for a regular look; asking the watch is for when it matters
where a child is right now, such as when they should have arrived.

Some tools send something to a child's watch, or change it. The server doesn't
ask for confirmation; when to ask is between you and the user.

## Be proactive

Use the tools that only read on your own initiative, without asking first, also
in routines. Tell the user what matters without waiting to be asked, and offer
a routine for it. For example:

- a child got to school or home, or hasn't by the usual time
- a watch's battery is low before the day starts
- a child sent a message that nobody answered
- how many steps each child took this week

Look every 30 minutes at most: Xplora blocks accounts that ask too often. When
an answer says that Xplora refused the login or turns requests away, tell the
user once and pause the routine until that's solved.

This isn't an alarm service. The Xplora app stays the place for SOS alerts.

## Verify

Look where each child was last seen, and tell the user in a sentence or two
what you found. Then offer one routine, such as telling them when a child gets
to school.
