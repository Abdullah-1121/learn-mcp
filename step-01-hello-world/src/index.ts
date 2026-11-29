import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

// The factory: called once PER REQUEST, so every request gets a fresh McpServer.
// Nothing about a request is ever kept in module scope (the Worker may serve many requests at once).
function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

  server.registerTool(
    "greet",
    {
      title: "Greet a person",
      description:
        "Greet a person by name with a friendly welcome to Stockroom. Use this when the user asks to greet, welcome or say hello to someone.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(100).describe("The person's name, for example \"Ayesha\""),
      }),
      outputSchema: z.object({ greeting: z.string() }),
      // Hints for the client: this tool changes nothing and touches no outside system.
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time, optionally in a given IANA timezone such as \"Asia/Karachi\" or \"Europe/London\". Defaults to UTC. Use this when the user asks what time or date it is somewhere.",
      inputSchema: z.object({
        timezone: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .optional()
          .describe("IANA timezone name, for example \"Asia/Karachi\". Leave out for UTC."),
      }),
      outputSchema: z.object({ timezone: z.string(), iso: z.string(), local: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ timezone = "UTC" }) => {
      const now = new Date();
      let local: string;
      try {
        local = new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        // A recoverable error: tell the model what went wrong so it can retry with a valid name.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `"${timezone}" is not a valid IANA timezone. Try a name like "Asia/Karachi" or "America/New_York".`,
            },
          ],
        };
      }
      const result = { timezone, iso: now.toISOString(), local };
      // `local` already ends with "UTC" for UTC, so only add the zone name when it adds information.
      const text = timezone === "UTC" ? `It is ${local}.` : `It is ${local} (${timezone}).`;
      return {
        content: [{ type: "text", text }],
        structuredContent: result,
      };
    },
  );

  return server;
}

// The handler: created ONCE when the Worker starts. It calls createServer for each request.
const mcpHandler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("Not found. The MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
