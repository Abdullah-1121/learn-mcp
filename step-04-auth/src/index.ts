import "./zod";
import { McpServer, ResourceNotFoundError, ResourceTemplate, type McpRequestContext } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { AuthEnv } from "./auth";
import { consentPage, loginPage } from "./pages";

// One note as stored in KV under "org:<orgId>:user:<userId>:note:<id>". Defined once, used for output schemas and types.
const noteSchema = z.object({ id: z.uuid(), account: z.string(), title: z.string(), body: z.string(), createdAt: z.iso.datetime() });
// The short fields, also kept in KV metadata, so list_notes needs one KV call instead of one per note.
const noteSummarySchema = noteSchema.omit({ body: true });
type Note = z.infer<typeof noteSchema>;
type NoteSummary = Omit<z.infer<typeof noteSummarySchema>, "id">;

// The verified tenant for one request. userId and orgId come from the token;
// role is re-read from D1 before the MCP handler runs.
type Tenant = { userId: string; orgId: string; role: string };

// Every key starts with the company, then the user, so one tenant can never
// guess or list another tenant's notes. Built only from the verified token.
const notePrefix = (tenant: Pick<Tenant, "orgId" | "userId">) => `org:${tenant.orgId}:user:${tenant.userId}:note:`;
const noteKey = (tenant: Pick<Tenant, "orgId" | "userId">, id: string) => `${notePrefix(tenant)}${id}`;

// Shared by list_notes and the note:// resource list, so both show the same notes the same way.
function toSummaries(keys: KVNamespaceListKey<NoteSummary>[], prefix: string) {
  return keys
    .filter((key) => key.metadata) // skip a key added by hand without our metadata, instead of failing the whole list
    .map((key) => ({ id: key.name.slice(prefix.length), ...key.metadata! }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Shared by get_note and resources/read, so the model sees the same text either way.
const formatNote = (note: Note) => `${note.title} (${note.account}, ${note.createdAt.slice(0, 10)})\n\n${note.body}`;

// If KV itself fails (an outage, a limit), the SDK would send the model the raw error text: unhelpful, and it
// can expose internals. So log the real error for us, and give the model a message it can act on.
const STORE_DOWN = {
  isError: true,
  content: [{ type: "text" as const, text: "The notes store could not be reached. Wait a moment and try again. If you passed a cursor, try again without it." }],
};
function kvSafe<A, R>(handler: (args: A) => Promise<R>) {
  return async (args: A): Promise<R | typeof STORE_DOWN> => {
    try {
      return await handler(args);
    } catch (error) {
      console.error("Notes store error:", error);
      return STORE_DOWN;
    }
  };
}
const noteId = z.uuid().describe('The note\'s id, a UUID such as "3f2b8c1e-9a4d-4e2b-8f1a-2c3d4e5f6a7b". Get it from list_notes.');

// Two titles are "similar" when they share at least half their words, ignoring case and punctuation.
// "Ali wants a price list on Friday" vs "Ali requested a price list on Friday" share 6 of 8 words.
function titlesAreSimilar(a: string, b: string): boolean {
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const wordsA = words(a);
  const wordsB = words(b);
  const shared = [...wordsA].filter((word) => wordsB.has(word)).length;
  const total = new Set([...wordsA, ...wordsB]).size;
  return total > 0 && shared / total >= 0.5;
}

// Find a note on the same account with a similar title, using only the metadata (one KV call).
// shortcut: checks the first 1,000 notes only, which is plenty for a demo; step 5 moves notes to Postgres, where SQL can search them all.
async function findSimilarNote(tenant: Tenant, account: string, title: string) {
  const prefix = notePrefix(tenant);
  const page = await env.NOTES.list<NoteSummary>({ prefix, limit: 1000 });
  const match = page.keys.find(
    (key) => key.metadata && key.metadata.account.toLowerCase() === account.toLowerCase() && titlesAreSimilar(key.metadata.title, title),
  );
  return match ? { id: match.name.slice(prefix.length), ...match.metadata! } : null;
}

// The factory: called once PER REQUEST with the auth info we passed to the
// handler. The notes live in KV, never in this server's memory.
function createServer(ctx: McpRequestContext): McpServer {
  const tenant = ctx.authInfo?.extra?.props as Tenant | undefined;
  if (!tenant) throw new Error("The MCP request has no tenant context.");
  const prefix = notePrefix(tenant);

  const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });

  server.registerTool(
    "list_notes",
    {
      title: "List account notes",
      description:
        "List the sales reps' account notes, newest first within each page: id, customer account, title and date, without the note text. Use this to browse notes or find a note's id. To read a note's full text, use get_note.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).default(20).describe("How many notes to return, 1 to 100. Defaults to 20."),
        cursor: z.string().max(1000).optional().describe("Leave out for the first page. To get the next page, pass the nextCursor from the previous list_notes result."),
      }),
      outputSchema: z.object({ notes: z.array(noteSummarySchema), nextCursor: z.string().nullable() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    kvSafe(async ({ limit, cursor }) => {
      const page = await env.NOTES.list<NoteSummary>({ prefix, limit, cursor });
      const notes = toSummaries(page.keys, prefix);
      const result = { notes, nextCursor: page.list_complete ? null : page.cursor };
      const lines = notes.map((n) => `- ${n.title} (${n.account}, ${n.createdAt.slice(0, 10)}) id: ${n.id}`);
      const more = result.nextCursor ? "\nMore notes exist: pass nextCursor to see them." : "";
      const text = notes.length ? `${notes.length} note(s):\n${lines.join("\n")}${more}` : cursor ? "No more notes." : "There are no notes yet.";
      return { content: [{ type: "text", text }], structuredContent: result };
    }),
  );

  // Admin-only: it reads auth data (the company's member list), never business
  // notes. The role in tenant comes from the database, not from the token or
  // from a tool argument, so a demoted member loses this on the next request.
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "List the people in your company with their role. Only a company admin can use this tool.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(z.object({ userId: z.string(), name: z.string(), email: z.string(), role: z.string() })),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (tenant.role !== "admin") {
        return { isError: true, content: [{ type: "text", text: "Only a company admin can list company members." }] };
      }

      try {
        const { results } = await env.AUTH_DB.prepare(
          `SELECT m."userId" AS userId, m."role" AS role, u."name" AS name, u."email" AS email
           FROM "member" m JOIN "user" u ON u."id" = m."userId"
           WHERE m."organizationId" = ?
           ORDER BY m."createdAt" ASC`,
        )
          .bind(tenant.orgId)
          .all<{ userId: string; name: string; email: string; role: string }>();

        const lines = results.map((member) => `- ${member.name} <${member.email}> (${member.role})`);
        return {
          content: [{ type: "text", text: results.length ? `${results.length} member(s):\n${lines.join("\n")}` : "The company has no members." }],
          structuredContent: { members: results },
        };
      } catch (error) {
        console.error("Member list error:", error);
        return { isError: true, content: [{ type: "text", text: "The member list could not be read. Try again in a moment." }] };
      }
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get one account note",
      description:
        "Get one account note by its id, including its full text. If you don't know the id, call list_notes first.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: noteSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    kvSafe(async ({ id }) => {
      const note = await env.NOTES.get<Note>(noteKey(tenant, id), "json");
      if (!note) {
        return { isError: true, content: [{ type: "text", text: `No note has the id ${id}. Call list_notes to see the existing ids.` }] };
      }
      return { content: [{ type: "text", text: formatNote(note) }], structuredContent: note };
    }),
  );

  server.registerTool(
    "create_note",
    {
      title: "Create an account note",
      description:
        'Save a new note about a customer account, for example after a call or a meeting ("Called Ali at Karachi Foods, wants a price list on Friday"). Returns the new note\'s id. If a note with a similar title already exists for the same account, nothing is saved and the result shows that note; after the user confirms they still want a new note, call again with allowDuplicate set to true.',
      inputSchema: z.object({
        account: z.string().trim().min(1).max(100).describe('The customer company the note is about, for example "Karachi Foods".'),
        title: z.string().trim().min(1).max(100).describe('A short summary, for example "Wants a price list on Friday".'),
        body: z.string().trim().min(1).max(2000).describe("The full note text, up to 2000 characters."),
        allowDuplicate: z
          .boolean()
          .default(false)
          .describe("Leave false. Set to true only after the user has confirmed they want this note even though a similar one exists."),
      }),
      outputSchema: noteSummarySchema,
      // Not read-only, but it only adds: nothing existing is changed or removed. Calling it twice makes two notes.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    kvSafe(async ({ account, title, body, allowDuplicate }) => {
      if (!allowDuplicate) {
        const similar = await findSimilarNote(tenant, account, title);
        if (similar) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Nothing was saved. A similar note already exists for ${similar.account}: "${similar.title}" (id ${similar.id}, ${similar.createdAt.slice(0, 10)}). Ask the user whether to save the new note anyway. If they say yes, call create_note again with allowDuplicate: true.`,
              },
            ],
          };
        }
      }
      const note: Note = { id: crypto.randomUUID(), account, title, body, createdAt: new Date().toISOString() };
      const summary: NoteSummary = { account, title, createdAt: note.createdAt };
      await env.NOTES.put(noteKey(tenant, note.id), JSON.stringify(note), { metadata: summary });
      mcpHandler.notify.resourcesChanged();
      return {
        content: [{ type: "text", text: `Created note ${note.id} for ${account}: "${title}".` }],
        structuredContent: { id: note.id, ...summary },
      };
    }),
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete an account note",
      description:
        "Permanently delete one account note by its id. This cannot be undone. If you don't know the id, call list_notes first.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: z.object({ deletedId: z.uuid() }),
      // Destructive: hosts should confirm first. Idempotent: deleting the same id again changes nothing more.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    kvSafe(async ({ id }) => {
      // KV's delete() succeeds even for a missing key, so check first to give an honest answer.
      if ((await env.NOTES.get(noteKey(tenant, id))) === null) {
        return { isError: true, content: [{ type: "text", text: `No note has the id ${id}, so nothing was deleted. Call list_notes to see the existing ids.` }] };
      }
      await env.NOTES.delete(noteKey(tenant, id));
      mcpHandler.notify.resourcesChanged();
      return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { deletedId: id } };
    }),
  );

  // A resource is READ, never called: the app or the user picks a note to attach, not the model.
  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      // shortcut: the list callback gets no cursor, so only the first 100 notes are listed; step 5 (Postgres) can page properly.
      list: async () => {
        const page = await env.NOTES.list<NoteSummary>({ prefix, limit: 100 });
        return {
          resources: toSummaries(page.keys, prefix).map((n) => ({
            uri: `note://${n.id}`,
            name: n.title,
            title: `${n.title} (${n.account})`,
            description: `Account note for ${n.account}, ${n.createdAt.slice(0, 10)}`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    { title: "Account note", description: "One sales rep's note about a customer account, as plain text.", mimeType: "text/plain" },
    async (uri, { id }) => {
      // The id comes from the client's URI, so check it before it touches KV.
      const parsed = z.uuid().safeParse(id);
      if (!parsed.success) throw new ResourceNotFoundError(uri.href);
      let note: Note | null;
      try {
        note = await env.NOTES.get<Note>(noteKey(tenant, parsed.data), "json");
      } catch (error) {
        console.error("Notes store error:", error); // the real error is for us; the client gets a plain message
        throw new Error("The notes store could not be reached. Try again in a moment.");
      }
      // The spec says a missing resource is an error, never empty contents.
      if (!note) throw new ResourceNotFoundError(uri.href);
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text: formatNote(note) }] };
    },
  );

  // A prompt is picked by the USER (often from a slash menu). It only builds a message; it does nothing itself.
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize this week's notes",
      description: "Summarize the account notes from the last 7 days, optionally only for one account or keyword.",
      argsSchema: z.object({
        // Kept short and quoted in the message: it is user text going into a prompt, so it must not be able to take it over.
        tag: z.string().trim().min(1).max(50).optional().describe('An account name or keyword, for example "Karachi Foods". Leave empty for all notes.'),
      }),
    },
    ({ tag }) => {
      const filter = tag ? ` Only include notes whose account or title mentions "${tag}".` : "";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text:
                `Summarize the sales reps' account notes from the last 7 days.${filter} ` +
                "Use the list_notes tool to find them (follow nextCursor if there are more pages), and read each one with get_note or its note:// resource. " +
                "Group the summary by account, list every follow-up with its date, and say clearly if there are no matching notes.",
            },
          },
        ],
      };
    },
  );

  return server;
}

// The handler: created ONCE when the Worker starts. It calls createServer for each request.
// notify.resourcesChanged() only reaches clients with an open subscriptions/listen stream on THIS Worker copy
// (the event bus is in memory), so most clients won't hear it. Fine here: clients re-list when they need to.
const mcpHandler = createMcpHandler(createServer);

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);

    // Better Auth owns the sign-in routes and the OAuth discovery documents.
    // The MCP plugin serves the root-level /.well-known files MCP clients look
    // for, so those requests go to the same handler. We load Better Auth lazily
    // so the MCP path does not pay for it on every cold start.
    if (pathname === "/api/auth" || pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      const { createAuth } = await import("./auth");
      return createAuth(env as AuthEnv).handler(request);
    }

    if (pathname === "/login") {
      return new Response(loginPage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (pathname === "/consent") {
      return new Response(consentPage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (pathname === "/mcp") {
      // The MCP endpoint is private. Better Auth verifies the access token and
      // gives us its claims; we then re-read the membership from D1, so a
      // removed or demoted user is refused on their very next call.
      const [{ createAuth }, { requireMcpAuth }] = await Promise.all([import("./auth"), import("@better-auth/mcp")]);
      const auth = createAuth(env as AuthEnv);
      const baseURL = env.BETTER_AUTH_URL.replace(/\/$/, "");
      const protectedFetch = requireMcpAuth(
        auth,
        async (mcpRequest, claims) => {
          const userId = typeof claims.sub === "string" ? claims.sub : undefined;
          const orgId = typeof claims.orgId === "string" ? claims.orgId : undefined;
          if (!userId || !orgId) {
            return Response.json({ error: "The access token has no company. Sign in again and choose a company." }, { status: 403 });
          }

          const membership = await env.AUTH_DB.prepare('SELECT "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ? LIMIT 1')
            .bind(userId, orgId)
            .first<{ role: string }>();
          if (!membership) {
            return Response.json({ error: "You are not a member of this company any more." }, { status: 403 });
          }

          const token = mcpRequest.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
          const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
          return mcpHandler.fetch(mcpRequest, {
            authInfo: {
              token,
              clientId: typeof claims.azp === "string" ? claims.azp : "unknown",
              scopes,
              resource: new URL(`${baseURL}/mcp`),
              expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
              extra: { props: { userId, orgId, role: membership.role } satisfies Tenant },
            },
          });
        },
        { resource: `${baseURL}/mcp` },
      );

      return protectedFetch(request);
    }

    return new Response("Not found. The MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
