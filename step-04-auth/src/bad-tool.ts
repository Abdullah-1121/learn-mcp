// A DELIBERATELY BAD version of create_note, kept only for comparison (see BAD-VS-GOOD.md).
// It is NOT registered on the server. To try it in the MCP Inspector, call registerBadTool(server)
// inside createServer in index.ts, then remove the call again before you commit.
import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

export function registerBadTool(server: McpServer): void {
  server.registerTool(
    "save", // vague: save what? A note, a file, a setting?
    {
      // No title, no description and no annotations: the model must guess, and the host assumes the worst.
      // any: deliberately loose, so the model can send anything (a string, an object, nothing useful).
      inputSchema: z.object({ data: z.any() }),
    },
    async ({ data }) => {
      // Two calls in the same millisecond get the same key, so one note silently overwrites the other.
      await env.NOTES.put(`note:${Date.now()}`, JSON.stringify(data));
      return { content: [{ type: "text", text: "ok" }] }; // no id: the model can't refer to what it saved
    },
  );
}
