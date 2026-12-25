# xplora-mcp-app

A self-hosted MCP server for the owner's kids' Xplora watches: remote, on a Cloudflare Worker (free plan) with a Durable Object, or on the owner's own computer, running the same code. First client is Muse, but it must work with any MCP client. Unofficial.

## Architecture

- `src/index.ts`: the Worker. OAuth (workers-oauth-provider, one provider per origin) around `/mcp`; routes `/`, `/authorize` and `/muse.md` (from `docs/muse.md`).
- `src/site.ts`: the pages both versions have: `/setup`, `/media/<sealed link>`, `/tiles/<sealed link>/z/x/y.png` (map images, from OpenStreetMap).
- `src/local/`: the command for the owner's own computer (`npx -y xplora-mcp-app`), below.
- `src/server.ts`: the tools that read, and the map resource. `src/changes.ts`: the tools that send or change. Built per request, no state.
- `src/map.html`: the MCP Apps view of the tools that answer with places. One file, no library, `textContent` only: names come from other people.
- `src/temporary.ts`: school mode for now and alarms that ring once. Xplora only has weekly ones, so the Durable Object's alarm removes them when they're over.
- `src/account.ts`: the one Xplora sign-in and the short-lived answer cache; runs in the Durable Object `XploraVault` (`src/vault-do.ts`), instance "owner". Instance "keyring" holds the generated encryption key.
- `src/vault.ts`: rate limits, PIN lockout.
- The pages, one question each: `src/landing.ts` (`/`: which assistant, copy the address, where it goes), `src/authorize.ts` (connecting: PIN, then the Xplora login if none works), `src/setup.ts` (`/setup`: PIN, a list, `?show=` for each question), `src/login.ts` (the Xplora login, for both). `src/assistants.ts`: the assistants known by their return address. `src/html.ts` is the design. `src/pin.ts`: the PIN, and the cookie that stands in for it afterwards.
- `src/xplora/operations.ts`: the only requests the server can make. `src/xplora/api.ts`: HTTP, auth, errors. `src/xplora/read.ts`: lenient parsers.
- `test/emulator/`: Xplora imitated, and checked against what a real account answered (`observed.json`). `test/e2e/`: the bundle wrangler would deploy, in Miniflare; any request that isn't to Xplora or for a map image fails it.
- `scripts/probe.mts`: the owner runs it against the real account; it prints shapes only. Its questions are in `scripts/survey.mts`, which the emulator's test asks too.
- `test/local/`: the local server around a made-up project (`host.test.ts`), and the npm package against the emulator (`command.test.ts`). `test/e2e/parity.test.ts` puts the same questions to the Worker and to the command, and expects the same answers.
- `docs/xplora-api.md`: every operation known, and which never to call.

## On the owner's own computer

The same Durable Object class, tools and pages as on Cloudflare; `src/local/` only stands in for what Cloudflare provides.

- `index.ts` is the command: it connects an assistant's stdio to the server, starting that first if needed, and has `setup` and `reset`. `daemon.ts` is the server: one background process for all assistants, because the class counts on running once. They meet at a socket in `~/.xplora-mcp-app` (`about.ts`), and a newer command replaces an older server that no assistant uses.
- `objects.ts` runs the class and its alarms, `storage.ts` keeps its data in one SQLite file that also is the lock, `web.ts` serves the pages on 127.0.0.1, `choose-pin.ts` stands in for entering `OWNER_PIN` when deploying, and is the first page there. Only it and `app.ts` are about Xplora.
- No OAuth: only this computer's user can reach the socket. A command goes on only when the answer is the id in the server's folder, because on Windows another account's program could take the socket's name while the server is off. `env.LOCAL` is set for the few texts that differ, and the settings leave out the assistants.
- `src/local/` never imports `src/index.ts` or the OAuth library, and the Worker never imports `src/local/` (`test/local/apart.test.ts`).
- What a tool says is the same in both. The one exception is about taking school mode or an alarm off a watch later (`removalNote`): the computer can be off then. Put anything else that differs in the README's section, or remove the difference.
- The server stays as long as something has to be taken off a watch, however long that is. Timers stand still while a computer sleeps, so `objects.ts` looks at the clock every minute.
- Nothing but MCP goes to stdout, and nothing is logged. Everything the server needs is bundled, so its libraries are in `devDependencies`.

## Releases and deployments

- This repository is public and deploys nothing. The Deploy to Cloudflare button makes each person a private copy, which Cloudflare builds from (the owner's is `xplora-mcp-app-deployment`).
- Conventional commits (`feat:`, `fix:`, …). release-please opens a release pull request from them; merging it tags `xplora-mcp-app-vX.Y.Z` and publishes the command to npm. Copies check for the tag daily, and `npx` gets the newest package.
- npm trusts the workflow `release-please.yml` of this repository (trusted publishing), so no token is stored. Don't rename that file. Its job `npm` may publish, so it installs and builds nothing: it takes what the job `package` tested and packed.
- `server.json` is the entry in the official MCP registry, sent by the job `registry` at each release (GitHub's sign-in, no token). The registry checks that `mcpName` in the npm package is the same name. It gives no `remotes`: a server's address is each person's own, and an entry with one looks like a hosted server.
- To be found: `glama.json` lets the owner claim the Glama listing, and the README's first lines and questions use the words people search for. Claim nothing there that isn't true.
- The build script is called `build:local`, not `build`: Cloudflare would run that one before each deploy.
- The button drops `.github/`, so the update workflow is also in `docs/`: change both together. `/setup` links to GitHub's editor with it filled in while `UPDATES_OFF` is set.
- A copy's `wrangler.jsonc` holds its resource ids and is merged by the new release's `scripts/merge-wrangler.mjs`.
- Everything here is public: no real names, places, numbers, ids or messages in code, tests, docs or commits.

## Rules that must hold

- Never log requests, tool arguments, answers, tokens or logins. Observability is off in `wrangler.jsonc`.
- Real credentials never go into chat, the repo or logs. The owner enters them on `/setup` or in the probe. Tests never contact Xplora, never use the real `~/.xplora-mcp-app` and never open a browser: use `test/local/support/computer.ts`.
- Xplora blocks heavy users (support named 3,000 requests an hour). The server itself never polls; the only thing it does unasked is removing what `src/temporary.ts` added. A call from an assistant, also from a routine, is a person's use: the instructions and `docs/muse.md` tell assistants to be proactive, and to look every 30 minutes at most. Keep the request and sign-in caps. A refused login is never tried again until the owner saves it again.
- Every connected app can use every tool: no switch, and nothing tells the app to ask first, by the owner's choice. The connect page says what it can do. Sending and changing are capped per hour, are never retried except after a refused token, and say so when the outcome is unknown.
- On Cloudflare, the Durable Objects stay in the EU jurisdiction. Changing that, or their names, on a deployed server loses the login.
- `E000004` means a dead token, a wrong password, a blocked account or a retired app key: don't claim to know which.
- The connect page names who gets access by the whole return address (`src/assistants.ts`), never by what an app calls itself.
- That the PIN was right is never in a page, not even sealed: only in an HttpOnly cookie, for one path and, when connecting, for that one request.
- Pages are for people who aren't technical: one question, about 15 words and never more than 40, what to do next in every error, details behind `ask()`. They meet WCAG 2.2 AA and work with password managers: never `autocomplete="off"` on a PIN or password, and one button in a form that has one. `test/pages.test.ts` calls `seePage` on every page.
- A pressed button says that its answer is on its way, and a second press sends nothing: `BUSY_SCRIPT` in `src/html.ts`, on every page with a form, allowed by the hash beside it. One that waits for Xplora has words of its own (`takesLong`). It's only for the eyes: every form works without it, and the server handles two presses by itself. No test runs it, so try a change to it in a browser.

## Known and unknown

`test/emulator/README.md` lists what was seen on a real account and what's assumed. Every read and change this server makes has worked there, except opening an MP3 message. Don't trust a community client over it, and move an assumption up only when it was observed.

Also seen: the web app key signs in without signing the phone out, and tokens last 35 days.

Seen since the first deploy: Xplora accepts requests from Cloudflare's addresses, the EU jurisdiction (`src/env.ts`) works, and the Worker runs in Helsinki.

## Working here

- `npm run check`, `npm run lint`, `npm test`. The Worker: `.dev.vars` with `OWNER_PIN=…`, `npm run dev`, http://localhost:8787. The command: `npm run build:local`, then `XPLORA_MCP_APP_DIR=<a new folder> node dist/local/index.js setup`.
- `PAGES_OUT=<file> npx vitest run test/pages.test.ts` saves every page, to look at them all.
- The command has to work on the oldest Node.js in `engines`; wrangler needs a newer one, so CI runs only `test/local` there.
- Dependencies are pinned exactly, at the latest versions, with a clean `npm audit`.
- Comments: only a non-obvious why.
- Commit and push only when asked.
