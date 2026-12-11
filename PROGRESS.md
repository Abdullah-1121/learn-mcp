# My Bootcamp Progress

Deadline: **Sunday 13 December 2026, 11:59 PM PKT**. Goal: Professional level (steps 1–10) done well, then more if time allows.

> New session (OpenCode or Claude)? Say: "Read PROGRESS.md and the latest step's NOTES.md, then continue where we left off."

## Steps

| Step | Status | Tag | Live /mcp URL | Date |
| --- | --- | --- | --- | --- |
| 00 Readiness check | ✅ Done | step-00-done | — | 2026-11-27 |
| 01 Hello world | ✅ Done | step-01-done | https://learn-mcp-step-01.abdxaka.workers.dev/mcp | 2026-11-29 |
| 02 Tool design | ✅ Done | step-02-done | https://learn-mcp-step-02.abdxaka.workers.dev/mcp | 2026-11-30 |
| 03 Resources and prompts | ✅ Done | step-03-done | https://learn-mcp-step-03.abdxaka.workers.dev/mcp | 2026-12-01 |
| 04 Auth + D1 | 🚀 Tested, screenshots saved, secret rotated; defence video + tag left | pending | https://learn-mcp-step-04.abdxaka.workers.dev/mcp | 2026-12-04 |
| 05 Relational DB + 3NF (Neon) | ✅ Done | step-05-done | https://learn-mcp-step-05.abdxaka.workers.dev/mcp | 2026-12-10 |
| 06 Neon production (Hyperdrive + RLS) | 🚀 Deployed, tested in both apps, fallback removed; reflection + tag left | pending | https://learn-mcp-step-06.abdxaka.workers.dev/mcp | 2026-12-11 |

## Where I left off

Step 05 is deployed at `https://learn-mcp-step-05.abdxaka.workers.dev/mcp`. Neon `step-05` migrations 001-004 are applied, Worker secrets are set, and the signed-in company was seeded with demo sales data. Read-only tools (`describe_schema`, `answer_business_question`, `compare_designs`) are live; Claude/ChatGPT screenshots were saved as `claude.png`/`chatgpt.png`.

Step 05 is tagged `step-05-done`. Step 04: screenshots renamed and the GitHub OAuth secret rotated (new OAuth app); still needs the defence video (milestone) and the `step-04-done` tag. Step 06 is deployed (Hyperdrive only, `DATABASE_URL` fallback removed), tested in Claude and ChatGPT with screenshots; next: write the reflection in its NOTES.md, optional `claude-4.png` paging screenshot, commit, tag `step-06-done`. Then Step 07 (multi-tenancy).

Tooling: now working in **OpenCode v2**; the config at `../opencode.jsonc` keeps the "AI never commits, pushes or tags" boundary, and `AGENTS.md` is still auto-loaded. The three bundled MCP skills live in `.claude/skills/`; OpenCode discovers them automatically when it is started inside `learn-mcp/`.

Green squares: commits in a fork don't count on the GitHub contribution graph. That's normal and doesn't affect grading. Don't detach the fork before the hackathon is graded.

Tag lesson: copy tag names exactly from the checklist (lowercase). macOS ignores upper/lower case in tag names, so the remote's stray `Step-01-Done` and `step-01-done` share one local ref. Leave it: don't delete pushed tags.

To do: submit the form (editable until the deadline) by 12 Dec at the latest: https://forms.gle/u1m8F7UjDJxk3J9M6

## To study (gaps found)

- [ ] Book 14.8 Async and await (Promises, `await`)
- [ ] Book 19.3 Block 3 (`GROUP BY` + `SUM`)

## Concepts I can explain (practice for the defence videos)

- Fork vs clone vs upstream; syncing my fork
- Environment variables only last for one terminal session
- Zod validates tool input before anything runs (`safeParse`, `.int()`, `.positive()`)
- Promise = a buzzer for a value that isn't ready yet; `await` waits for it
- HTTP status codes: 200 OK, 401 no or bad token, 403 not allowed, 404 not found
- Primary key vs foreign key
- Secrets: `.dev.vars` locally, `wrangler secret put` in production; a leaked key gets rotated first
- A rule in a prompt is not a permission: `../opencode.jsonc` blocks OpenCode from git commit, push and tag (and `.claude/settings.json` did the same for Claude Code)

- Stateless server: `createMcpHandler(createServer)` takes the factory (a callback), not `createServer()`, so every request gets a fresh McpServer and nothing leaks between users
- `dependencies` ship inside the Worker; `devDependencies` (wrangler, typescript) are only for building
- Versions are pinned exactly (no `^`), so the grader runs exactly what I tested
- npm blocks packages' install scripts by default (supply-chain safety); the step works without them

- Workers KV = a shared key-value "cupboard" every Worker copy reads; memory dies with one copy
- Pagination: `list_notes` returns a page plus a `nextCursor` bookmark
- Return `isError: true` (we choose the message) vs throw (we lose control, raw details leak)
- A wrong answer that looks like success (silent failure) is worse than an error
- Annotations describe a tool honestly; spec defaults assume the worst (destructive, open world)
- Descriptions must not command the model ("always do X"); put real checks in the server

- Three primitives, three controllers: the model picks tools, the app/user picks resources, the user picks prompts
- Resource template `note://{id}` = one pattern for many notes; a missing note is an error (-32602), never empty contents
- List-changed notifications only reach a client with an open `subscriptions/listen` stream on the same Worker copy; Claude kept an old list until I reconnected
- ChatGPT uses only tools today, so I kept `get_note` as well as the `note://` resource
- Prompts are rarely used now; skills over MCP (step 10) are picked by the model and load on demand

- OAuth roles: the MCP client wants access, the user signs in, Better Auth is the authorization server, and `/mcp` is the protected resource
- PKCE: the client sends a hashed one-time secret when it starts, then the real secret when it exchanges the code, so a stolen code is not enough
- Access token vs session: the browser session is a cookie for `/login`; the MCP client gets a short-lived bearer token for `/mcp`
- JWT claims: `sub` = user, `orgId` = company, `aud` = this `/mcp` endpoint, `azp` = client, `iss` = who signed it; the server checks all of them
- Tenant isolation: `orgId` and `userId` come only from the verified token, never from a tool argument; role is re-read from D1 on every request
- D1 is for auth data only; notes stay in KV under `org:<orgId>:user:<userId>:note:`
- CIMD is a URL that points at a client's metadata document; DCR is dynamic client registration; CIMD is preferred, DCR kept for older clients
- A public MCP client has no client secret, so PKCE and exact redirect URIs do the protecting

## Changes I made to Claude's suggestions (for "one change you made" in defences)

- Step 01, `get_time`: the UTC answer said "UTC (UTC)", because the formatted date already ends with "UTC". I made it add the zone name in brackets only when it isn't UTC, so Karachi still shows "(Asia/Karachi)".
- Step 02, `create_note`: in testing, both apps saved the same note twice. I decided it should ask me first: the server finds a similar note on the same account (half the title words shared), saves nothing, and the model asks; `allowDuplicate: true` saves after I confirm.
- Step 04, CIMD fetch: our first fetcher used `redirect: "manual"` but did not explicitly refuse redirects. I made it throw for 301/302/303/307/308, still allow 304 (cached copy is current), keep HTTPS-only, and added a test for each case.
