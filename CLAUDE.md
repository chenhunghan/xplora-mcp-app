# xplora-mcp-app

A self-hosted remote MCP server for the owner's kids' Xplora watches, on a Cloudflare Worker (free plan) with a Durable Object. First client is Muse, but it must work with any MCP client. Unofficial.

## Architecture

- `src/index.ts`: OAuth (workers-oauth-provider, one provider per origin) around `/mcp`; routes `/`, `/authorize`, `/setup`, `/media/<sealed link>`, `/muse.md` (from `docs/muse.md`).
- `src/server.ts`: the tools. Built per request, no state.
- `src/account.ts`: the one Xplora sign-in and the short-lived answer cache; runs in the Durable Object `XploraVault` (`src/vault-do.ts`), instance "owner". Instance "keyring" holds the generated encryption key.
- `src/vault.ts`: rate limits, PIN lockout, settings.
- `src/xplora/operations.ts`: the only requests the server can make. `src/xplora/api.ts`: HTTP, auth, errors. `src/xplora/read.ts`: lenient parsers.
- `test/emulator/`: Xplora imitated, and checked against what a real account answered (`observed.json`). `test/e2e/`: the bundle wrangler would deploy, in Miniflare; any request that isn't to Xplora fails it.
- `scripts/probe.mts`: the owner runs it against the real account; it prints shapes only. Its questions are in `scripts/survey.mts`, which the emulator's test asks too.
- `docs/xplora-api.md`: every operation known, and which never to call.

## Releases and deployments

- This repository is public and deploys nothing. The Deploy to Cloudflare button makes each person a private copy, which Cloudflare builds from (the owner's is `xplora-mcp-app-deployment`).
- Conventional commits (`feat:`, `fix:`, …). release-please opens a release pull request from them; merging it tags `xplora-mcp-app-vX.Y.Z`. Copies check for that daily.
- The button drops `.github/`, so the update workflow is also in `docs/`: change both together. `/setup` links to GitHub's editor with it filled in while `UPDATES_OFF` is set.
- A copy's `wrangler.jsonc` holds its resource ids and is merged by the new release's `scripts/merge-wrangler.mjs`.
- Everything here is public: no real names, places, numbers, ids or messages in code, tests, docs or commits.

## Rules that must hold

- Never log requests, tool arguments, answers, tokens or logins. Observability is off in `wrangler.jsonc`.
- Real credentials never go into chat, the repo or logs. The owner enters them on `/setup` or in the probe. Tests never contact Xplora.
- Xplora blocks heavy users (support named 3,000 requests an hour). Nothing polls on its own. Keep the request and sign-in caps. A refused login is never tried again until the owner saves it again.
- Sending and changing are off until the owner turns them on, are never retried except after a refused token, and say so when the outcome is unknown.
- The Durable Objects stay in the EU jurisdiction. Changing that, or their names, on a deployed server loses the login.
- `E000004` means a dead token, a wrong password, a blocked account or a retired app key: don't claim to know which.

## Known and unknown

`test/emulator/README.md` lists what was seen on a real account and what's assumed. Every read and change this server makes has worked there, except opening an MP3 message. Don't trust a community client over it, and move an assumption up only when it was observed.

Also seen: the web app key signs in without signing the phone out, and tokens last 35 days.

Not known until the first deploy: whether Xplora accepts requests from Cloudflare's addresses, and whether the free plan accepts the EU jurisdiction (`src/env.ts`). The placement in `wrangler.jsonc` works in the sibling wilma-mcp-app.

## Working here

- `npm run check`, `npm run lint`, `npm test`. Local: `.dev.vars` with `OWNER_PIN=…`, `npm run dev`, http://localhost:8787/setup.
- Dependencies are pinned exactly, at the latest versions, with a clean `npm audit`.
- Comments: only a non-obvious why.
- Commit and push only when asked.
