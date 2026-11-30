# Bad tool vs good tool: `save` vs `create_note`

The model never reads our code. It chooses and calls a tool only from its **name, description and schema**. So the same job, saving a note, gets called correctly or wrongly depending on how the tool is described.

The bad version is in `src/bad-tool.ts` (not registered on the server). The good version is `create_note` in `src/index.ts`.

| | Bad: `save` | Good: `create_note` | Why the good one gets called correctly more often |
| --- | --- | --- | --- |
| **Name** | `save` | `create_note` | "save" could mean a file, a setting or a note, so the model may pick it for the wrong job, or skip it for the right one. A verb plus an object says exactly what it does. |
| **Description** | None | Says what it saves, gives an example ("Called Ali at Karachi Foods…"), says it returns the id and that each call makes a separate note | The description is the model's only instructions. With none, the model guesses from the name. |
| **Input schema** | `data: any` | `account`, `title`, `body`, each required, trimmed, length-limited and described | With `any`, the model can send a bare string, an empty object or a 10 MB blob, and nothing stops it. Named fields tell it what to collect from the user, and Zod rejects bad calls before any code runs. |
| **Output** | `"ok"` | `Created note <id> for Karachi Foods: "…"` plus `structuredContent` | "ok" has no id, so a follow-up like "delete that note" is impossible. |
| **Annotations** | None | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` | With no annotations, hosts assume the worst (destructive, talks to the outside world) and warn the user about a harmless create. |
| **Storage** | Key `note:<timestamp>`, no metadata | Key `note:<uuid>`, title, account and date in metadata | Two saves in the same millisecond overwrite each other silently. With no metadata, `list_notes` can't show the note, so it seems to vanish. |
| **Errors** | KV failures throw raw text to the model | `kvSafe` returns a clear "try again" message and logs the details | The model can recover from a message it understands, and it never sees internal details. |

## What this looks like in a chat

A rep says: *"Note that Ali at Karachi Foods wants a price list on Friday."*

- **With `save`:** the model might not connect "note" to "save". If it does, it sends `{ data: "Ali wants price list" }`, losing the account, and gets back "ok". Later, "show my notes for Karachi Foods" finds nothing, and "delete it" is impossible without an id.
- **With `create_note`:** the description matches "note", and the schema asks for `account`, `title` and `body`, so the model fills in Karachi Foods. The rep gets back an id the model can use in the next call.

**In one line:** a tool's name, description and schema *are* its interface for the model. Vague in means wrong calls out.
