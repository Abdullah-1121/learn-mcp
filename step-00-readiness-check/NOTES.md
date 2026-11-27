# Step 00: Readiness Check — Notes

## Tool versions

| Tool | Version |
| --- | --- |
| node | v26.7.0 |
| npm | 11.19.0 |
| git | 2.55.0 |
| wrangler | 4.169.0 |

Node was v20 at first (an old copy in `~/.local/bin` came earlier in PATH than Homebrew's Node 26). I moved the old copy aside so Node 26 is used.

## Checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Pending (commit, tag and push in GitHub Desktop) | — |
| 2. The terminal | Yes | — (learned: `export` only lasts for that terminal session) |
| 3. Reading TypeScript | Yes, after help with Zod rules and Promises | To read: 14.8 Async and await |
| 4. HTTP, JSON and APIs | Yes | — |
| 5. SQL basics | Yes, after a correction on `GROUP BY` + `SUM` | To read: 19.3 Block 3 |
| 6. Keeping secrets safe | Yes | — (learned: `.dev.vars` is Wrangler's local secrets file; rotate a leaked key first) |
| 7. Working with Claude | Yes | — (learned: a rule in a prompt is not a permission; enforce it with settings) |
