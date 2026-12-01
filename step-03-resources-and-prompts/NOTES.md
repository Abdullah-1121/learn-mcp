# Step 03: Resources and Prompts — Notes

**Live MCP URL:** https://learn-mcp-step-03.abdxaka.workers.dev/mcp

## What I built

The step 2 notes server, now offering the same notes all three MCP ways:

| Primitive | Name | Who picks it | What it does |
| --- | --- | --- | --- |
| Tools | `list_notes`, `get_note`, `create_note`, `delete_note` | The **model** | Unchanged from step 2 |
| Resource | `note://{id}` (a resource template) | The **app or user** | Each note can be attached to a chat; reading it returns the note as plain text |
| Prompt | `summarize_notes` (optional `tag`) | The **user** | A ready-made request: "summarize this week's notes", optionally for one account or keyword |

Step 3 has its own KV namespace (`learn-mcp-step-03-notes`), so test notes here never show up in my live step 2 server.

## The prompt: `summarize_notes`

- **Argument:** `tag` is optional, up to 50 characters, for example `Karachi Foods`. Notes have no tag field, so a tag means "an account name or keyword in the title".
- **What it returns:** one user message telling the model to call `list_notes` (following `nextCursor` if there are more pages), read each note with `get_note` or its `note://` resource, group the summary by account, list follow-ups with dates, and say clearly if nothing matches.
- **It does nothing by itself.** A prompt only builds a message. The model still does the work with the tools.
- **Safety:** the tag is user text that goes into a prompt, so it is length-limited and put in quotes. The spec says to validate prompt inputs so they can't take the message over.

## Why MCP prompts are rarely used today

- **They depend on the app's UI.** A prompt only exists if the app shows a menu for it (like a slash command). Some apps show them, some hide them, and some don't support them at all. So a feature built as a prompt may simply be invisible.
- **The user has to know it's there and pick it.** The model can't reach for a prompt on its own when it would help. If the user doesn't open the menu, the prompt never runs.
- **They are one-shot text.** A prompt pastes a message at the start of a task. It can't bring scripts or reference files, and it can't keep helping later in the conversation.
- **Better options arrived.** Clients added their own saved prompts and projects, and MCP added skills (step 10), which do the "reusable know-how" job better. The MCP maintainers say prompts have mostly fallen out of use. They are still in the spec and not deprecated, which is why this step keeps just one small prompt.

## Prompt vs skill served over MCP (step 10)

| | MCP prompt | Skill over MCP |
| --- | --- | --- |
| **Who picks it** | The **user**, from a menu | The **model**, when the task matches the skill's description |
| **When it loads** | Once, at the moment the user picks it: its text becomes the first message | On demand: the model sees only a short name and description, and reads the full skill (a `skill://` resource) only when it needs it |
| **What it can carry** | Messages | Instructions plus extra files the model can read when needed |
| **Across clients** | Only works where the app has a prompt menu | Built on resources (`resources/read`), which more clients support, and the model decides, so it doesn't depend on a menu |

**In one line for my defence:** a prompt is a button the user must find and press; a skill is know-how the model picks up by itself when the task calls for it, so it works in more apps and needs no UI.

## Resources: choices I made

- **One template, many notes.** `note://{id}` covers every note, instead of registering each note separately.
- **Same text as `get_note`.** Both use one `formatNote` helper, so the tool and the resource can't drift apart.
- **The id is checked first.** The id in the URI comes from the client, so it must be a UUID before it touches KV.
- **"Not found" is an error.** A missing or malformed id returns the spec's not-found error (`-32602`), never empty contents.
- **KV failures stay private.** The real error goes to my logs, and the client gets a plain "try again" message.
- **Shortcut: up to 100 notes in the list.** The SDK's list callback gets no cursor, so the resource list shows the first 100 notes. Step 5 moves notes to Postgres, where proper paging is easy.
- **The list-changed notification is real, but few clients will hear it.** `create_note` and `delete_note` call `mcpHandler.notify.resourcesChanged()`. It only reaches a client that holds an open `subscriptions/listen` stream on the same copy of the Worker, because the event bus lives in memory. My server is stateless and has many copies, so most clients won't get it. That's fine here: clients re-list the notes when they need them, and nothing breaks if the notification is missed.

## Tool, resource or prompt? A review of every feature

The question I ask for each feature: **who should decide when it's used, and does it change anything?**
- Anything that changes data has to be a tool.
- Data the user wants to attach on purpose is a resource.
- A task the user starts by hand is a prompt.

| Feature | Is | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model chooses the page size and follows `nextCursor`. That's a function call with arguments, not one fixed address. |
| `get_note` | Tool | The model needs to fetch a note by itself in the middle of a task, for example while running `summarize_notes`. |
| `note://{id}` | Resource | The rep chooses which note to attach. It's read-only data with a fixed address, so it reads better as an attachment than as something the model has to call. |
| `create_note` | Tool only | It writes data. Resources and prompts must never change anything. |
| `delete_note` | Tool only | It deletes data, and its annotation tells hosts to ask first. A resource could never do this. |
| `summarize_notes` | Prompt (for now) | A manager starts it by hand ("give me this week's summary"). The prompt only writes the request; the tools do the work. |

**Why one note is reachable both ways (`get_note` and `note://`).** I kept the overlap on purpose:
- They're controlled by different parties: the tool by the model, the resource by the user.
- Not every client shows resources, ChatGPT included, so the tool keeps notes reachable everywhere.
- Both use one `formatNote` helper, so the two answers can't drift apart.

### What I'd move or add

1. **Add an account resource, `account://{name}/notes`.** Stockroom's ask was to attach *an account's* notes, and today a rep has to attach them one at a time. This resource would return all of that account's notes as one text document. It's still read-only, so it belongs as a resource. I'd add it when notes move to Postgres (step 5), where "all notes for one account" is a simple query. With KV today, it would mean scanning every note.
2. **Move `summarize_notes` to a skill in step 10.** As a skill, the model can pick up "how we summarize account notes" by itself, and it works in apps without a prompt menu. I'd keep the prompt only while step 3 needs it.
3. **Keep the write tools as tools.** Nothing here should move from tool to resource: everything left is either a write or needs model-chosen arguments.
4. **Later: proper paging for the resource list.** The `note://` list shows only the first 100 notes. When notes are in Postgres, the list can page through all of them.

## What I saw in Claude and ChatGPT (tested 2026-12-01)

| | Tools | Resources (`note://`) | Prompt (`summarize_notes`) |
| --- | --- | --- | --- |
| **Claude** | ✅ Works | ✅ Under **+ → Plugins → Stockroom Notes (Step 3) → "Add from…"**. An attached note is answered without any tool call. | ✅ In the same menu. Claude asks for the `tag`, sends the prompt's text as an attached block, then calls `list_notes` and `get_note` |
| **ChatGPT** | ✅ `list_notes` then `get_note` work | ❌ Not shown anywhere | ❌ Not shown (not under **+**, not with `/`) |
| **MCP Inspector** | ✅ | ✅ `resources/list` and `resources/templates/list` OK | ✅ `prompts/list` OK |

What I learned from testing:
- **Claude showed no notes at first.** The connector fetched the resource list when I connected, before the notes existed, and didn't fetch it again. After I reconnected, the notes appeared. This is the list-changed notification problem in real life: my stateless server can't push "the list changed" to Claude, so the client keeps an old list until it fetches again.
- **ChatGPT only uses tools.** It ignores MCP resources and prompts today. So the same notes still reach ChatGPT users through `get_note`, which is why I kept the tool *and* the resource.
- **The prompt's filter is done by the model.** I typed the tag "Karachi Foods Notes". Claude said no note matched exactly, then guessed I meant Karachi Foods and left out Lahore Traders. The server doesn't filter anything, so a slightly wrong tag gives a fuzzy result. A server-side filter (step 5, Postgres) would be reliable.
- **Turn off old connectors.** ChatGPT first answered from an older Stockroom plugin, with step 2's notes, because it was still on in that chat. All the steps use the same tool names, so test each step with only its own connector on.
- **The Inspector speaks the older protocol.** Its log shows "LEGACY" (2025-era requests), and my 2026-07-28 server still answered, because the SDK serves older clients too.

## Screenshots

- `claude.png` / `claude-prompt.png`: the `summarize_notes` prompt run in Claude with a tag; it calls `list_notes` and `get_note` and leaves out Lahore Traders
- `claude-resource.png`: a note attached as a resource and answered without a tool call
- `chatgpt.png` / `chatgpt-note.png`: ChatGPT listing the step 3 notes and retrieving the full price-list note with the tools
- `inspector-connected.png`: the MCP Inspector connected, with `resources/list`, `resources/templates/list` and `prompts/list` all OK

## Tests

`npm test` runs 10 tests: the 6 from step 2, plus:
- a new note appears in `resources/list` as `note://<id>`, and `resources/read` returns its text;
- an unknown id and a malformed id both return a `-32602` error;
- `summarize_notes` with a tag returns a message that quotes the tag and names `list_notes`;
- `summarize_notes` without a tag has no filter sentence.

## Secrets

None in this step. No `.dev.vars` is needed.
