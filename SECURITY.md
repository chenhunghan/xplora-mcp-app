# Security

xplora-mcp-app holds a login that shows where children are, so security reports come first.

## Reporting a vulnerability

Use **Report a vulnerability** on this repository's *Security* tab. Please don't open a public issue. Say what you found, how to reproduce it, and the version (under *Who made this?* on your server's start page or in Settings). Never include a real login, PIN, or anyone's location or messages.

Fixes ship as a release. Servers with automatic updates pick it up within a day, or at once from *Actions → Update xplora-mcp-app*. On your own computer, restarting your assistants gets it.

## In scope

The Worker (`src/`), the command for your own computer (`src/local/` and the npm package), the update workflow, and the Deploy to Cloudflare setup.

On your own computer, the server is meant to keep out websites and other people who use that computer. Its pages answer only there, refuse other sites' forms, and ask for the PIN; until you've chosen one, whoever opens the setup page first can. Its folder is readable only by you.

Browsers send the cookie that keeps settings open to every page on 127.0.0.1 that you open, also one of another program. Whoever runs that program could use your open settings, for up to 15 minutes after you chose or entered the PIN.

## Out of scope

Xplora, Cloudflare, npm and the assistants themselves. Report those to them.

Programs that run as you on your own computer, including an assistant you allow to run commands: they can read what you can.
