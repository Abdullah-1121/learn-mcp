# Step 02: Designing Good Tools — Notes

**Live MCP URL:** https://learn-mcp-step-02.abdxaka.workers.dev/mcp

## What I built

Stockroom's account-notes tools for sales reps, stored in Cloudflare Workers KV (binding `NOTES`):

| Tool | What it does | Annotations |
| --- | --- | --- |
| `list_notes` | One page of notes (id, account, title, date), without the note text. Paginated with `limit` (1–100) and `cursor` | read-only |
| `get_note` | One full note by its UUID | read-only |
| `create_note` | Saves a note with `account`, `title` and `body`, and returns the new id | not destructive, not idempotent |
| `delete_note` | Permanently deletes one note by its UUID | destructive, idempotent |

Every tool returns a short text summary for the model plus `structuredContent` that matches its `outputSchema`.

## Choices I made

- **KV, not memory.** Cloudflare runs many copies of the Worker and stops them at any time, and our server is rebuilt for every request. A note kept in a variable would be lost or invisible to other copies. KV is one store that every copy reads.
- **Metadata for the list.** Each note's account, title and date are also stored as KV metadata, so `list_notes` is one KV call instead of one per note, and it leaves out the body to keep the model's context small.
- **Tight schemas.** Ids must be UUIDs (`z.uuid()`), text fields are trimmed and length-limited, and every field has a description. Bad calls are rejected before my code runs.
- **Descriptions point to each other.** For example, "If you don't know the id, call list_notes first", so the model chains the tools correctly.
- **Honest annotations.** The spec assumes the worst when a hint is missing, so `create_note` says `destructiveHint: false`. `delete_note` is idempotent (deleting twice leaves the same result) and `create_note` is not (twice makes two notes).
- **Recoverable errors.** Unknown ids return `isError: true` with a next step. If KV itself fails, `kvSafe` logs the real error for me and gives the model a short "try again" message, so it never sees internal details. A bad cursor never pretends there are no notes.
- **Local runs stay local.** I removed Wrangler's `"remote": true` so `npm run dev` and `npm test` use a simulated KV, not my live notes.
- **A change I made:** when I tested, both apps saved the same Karachi Foods note twice without noticing. I decided `create_note` should ask me first when a similar note already exists. The check runs on the server, not as an instruction in the description, because directory rules treat "always do X" descriptions as prompt injection, and the model could ignore them anyway. If the same account already has a note whose title shares at least half its words, nothing is saved and the model is told to ask me. If I say yes, it calls again with `allowDuplicate: true`. A test uses the real duplicate titles from my screenshots.

## Bad tool vs good tool

See [BAD-VS-GOOD.md](BAD-VS-GOOD.md) and the unregistered `src/bad-tool.ts`, a deliberately vague `save` tool compared with `create_note`.

## How to run, test and deploy

```bash
cd step-02-tool-design
npm install
npm run dev        # local server at http://localhost:8787/mcp, with simulated KV
npm test           # Vitest in the Workers runtime (5 tests)
npm run typecheck  # wrangler types && tsc
npm run deploy     # wrangler deploy
```

The KV namespace was created once with `npx wrangler kv namespace create NOTES`. Its id is in `wrangler.jsonc`. It isn't a secret, because it only works with my Cloudflare login.

## What I saw in Claude and ChatGPT

- Both apps picked the right tool for every prompt: `create_note` with the account filled in, `list_notes` for "what notes do I have", and the full note for "show me the full Karachi Foods notes".
- **Shared store, proven.** I ran the same prompts in both apps, and each one saw the other's notes. Claude said the extra notes "came from somewhere else… another session or a teammate". Two AI apps, one KV store.
- **Both asked before deleting.** Claude: "Which should I delete? Deleting can't be undone." ChatGPT: "Both notes or just one?" That came from the model reading the description ("cannot be undone"). The `destructiveHint` is only a hint, and real server-side confirmation comes in step 16.

## Screenshots

**Claude: asks which note to delete, then deletes** (`claude.png`)
![Claude delete](claude.png)

**Claude: creates two notes, then lists them** ![Claude create and list](claude-1-create-and-list.png)

**Claude: reads the full notes, then starts the delete** ![Claude get](claude-2-get-full-notes.png)

**ChatGPT: asks "both or just one?", then deletes** (`chatgpt.png`)
![ChatGPT delete](chatgpt.png)

**ChatGPT: creates notes** ![ChatGPT create](chatgpt-1-create.png)

**ChatGPT: lists notes and spots the duplicates from Claude** ![ChatGPT list](chatgpt-2-list.png) ![ChatGPT list summary](chatgpt-3-list-summary.png)

**ChatGPT: reads the full notes** ![ChatGPT get](chatgpt-4-get-full-notes.png)

## What I learned

- The model never reads my code: the name, description and schema *are* the interface.
- A wrong answer that looks like success (a silent failure) is worse than an error.
- Annotations describe a tool honestly; they don't change what it does.
- The real KV and the local simulator differ: a bad cursor returns an empty list locally but throws on Cloudflare, and my error wrapper handled both.

## Secrets

None. There is no API key in this step, so no `.dev.vars`. The KV id is not a secret.
