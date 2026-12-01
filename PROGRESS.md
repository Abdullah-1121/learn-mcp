# My Bootcamp Progress

Deadline: **Sunday 13 December 2026, 11:59 PM PKT**. Goal: Professional level (steps 1–10) done well, then more if time allows.

> New Claude session? Say: "Read PROGRESS.md and the latest step's NOTES.md, then continue where we left off."

## Steps

| Step | Status | Tag | Live /mcp URL | Date |
| --- | --- | --- | --- | --- |
| 00 Readiness check | ✅ Done | step-00-done | — | 2026-11-27 |
| 01 Hello world | ✅ Done | step-01-done | https://learn-mcp-step-01.abdxaka.workers.dev/mcp | 2026-11-29 |
| 02 Tool design | ✅ Done | step-02-done | https://learn-mcp-step-02.abdxaka.workers.dev/mcp | 2026-11-30 |
| 03 Resources and prompts | 🟡 Tested, not tagged | step-03-done | https://learn-mcp-step-03.abdxaka.workers.dev/mcp | 2026-12-01 |

## Where I left off

Step 03 is built, deployed and tested in Claude, ChatGPT and the Inspector (notes as `note://` resources + `summarize_notes` prompt, own KV namespace `learn-mcp-step-03-notes`). Next: review the diff in GitHub Desktop, commit, tag `step-03-done` (lowercase), push, sync the fork (it was 1 commit behind: README only), then update the form. A stray `Step-01-Done` tag points at the same commit as `step-01-done`: leave it, don't delete pushed tags.

Green squares: commits in a fork don't count on the GitHub contribution graph. That's normal and doesn't affect grading. Don't detach the fork before the hackathon is graded.

Tag lesson: copy tag names exactly from the checklist (lowercase). macOS ignores upper/lower case in tag names, so `Step-01-Done` and `step-01-done` collide locally.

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
- A rule in a prompt is not a permission: `.claude/settings.json` blocks Claude from git commit, push and tag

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

## Changes I made to Claude's suggestions (for "one change you made" in defences)

- Step 01, `get_time`: the UTC answer said "UTC (UTC)", because the formatted date already ends with "UTC". I made it add the zone name in brackets only when it isn't UTC, so Karachi still shows "(Asia/Karachi)".
- Step 02, `create_note`: in testing, both apps saved the same note twice. I decided it should ask me first: the server finds a similar note on the same account (half the title words shared), saves nothing, and the model asks; `allowDuplicate: true` saves after I confirm.
