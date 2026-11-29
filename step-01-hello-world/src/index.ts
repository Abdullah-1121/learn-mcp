import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";

// The factory: called once PER REQUEST, so every request gets a fresh McpServer.
// Nothing about a request is ever kept in module scope (the Worker may serve many requests at once).
function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });
  // Tools are registered here in the next prompt.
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
