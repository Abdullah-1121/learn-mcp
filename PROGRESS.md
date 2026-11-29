# My Bootcamp Progress

Deadline: **Sunday 13 December 2026, 11:59 PM PKT**. Goal: Professional level (steps 1–10) done well, then more if time allows.

> New Claude session? Say: "Read PROGRESS.md and the latest step's NOTES.md, then continue where we left off."

## Steps

| Step | Status | Tag | Live /mcp URL | Date |
| --- | --- | --- | --- | --- |
| 00 Readiness check | ✅ Done | step-00-done | — | 2026-11-27 |
| 01 Hello world | 🚧 In progress | | https://learn-mcp-step-01.abdxaka.workers.dev/mcp | |

## Where I left off

Step 01: all 8 prompts are done. It works in Claude and ChatGPT, and NOTES.md is written. Left for me: retake `chatgpt.png` with the tool call expanded, put NOTES.md into my own words, then commit, tag `step-01-done` and push. Next: Step 02, tool design.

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

## Changes I made to Claude's suggestions (for "one change you made" in defences)

- Step 01, `get_time`: the UTC answer said "UTC (UTC)", because the formatted date already ends with "UTC". I made it add the zone name in brackets only when it isn't UTC, so Karachi still shows "(Asia/Karachi)".
