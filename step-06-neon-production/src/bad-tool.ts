// A DELIBERATELY BAD version of a tool, kept only for comparison (see BAD-VS-GOOD.md).
// It is NOT registered on the server.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadTool(server: McpServer): void {
  server.registerTool(
    "save", // vague: save what?
    {
      // No title, no description and no annotations: the model must guess.
      inputSchema: z.object({ data: z.any() }),
    },
    async ({ data }) => {
      // Pretends to save but gives no useful result.
      void data;
      return { content: [{ type: "text", text: "ok" }] };
    },
  );
}
