# Step 01: Hello World — Notes

**Live MCP URL:** https://learn-mcp-step-01.abdxaka.workers.dev/mcp

## What I built

A minimal remote MCP server on Cloudflare Workers, reachable over Streamable HTTP at `/mcp`, with no sign-in. It has two read-only tools:

- **`greet`**: takes a required `name` (trimmed, 1–100 characters) and returns a welcome to Stockroom.
- **`get_time`**: takes an optional IANA `timezone` (defaults to UTC) and returns the current time. An unknown zone returns a recoverable error (`isError: true`) that tells the model how to fix the call.

Both tools return a short text summary for the model plus `structuredContent` that matches their `outputSchema`.

## Choices I made

- **Stateless server.** `createMcpHandler(createServer)` is created once, and it calls the `createServer` factory for every request, so each request gets a fresh `McpServer`. Nothing is kept in memory between requests. Step 01 tools keep no state, so a shared server would not break yet. From step 4, when a server is built for one signed-in user and company, sharing it would leak one company's data to another.
- **Validation with Zod.** Bad input (for example an empty name) is rejected by the SDK before my handler runs.
- **Helpful errors.** An invalid timezone returns a message with an example of a valid one, so the model can retry instead of getting stuck.
- **Annotations.** `readOnlyHint: true` and `openWorldHint: false`, because the tools change nothing and call no outside service. They are only hints: Claude still asked for permission the first time.
- **A change I made:** the UTC answer printed "UTC (UTC)", because the formatted date already ends with "UTC". I made it add the zone name in brackets only when the zone isn't UTC.
- **Pinned versions.** Exact versions, with no `^`. I used `@cloudflare/vitest-plugin` because `@cloudflare/vitest-pool-workers` has been renamed and deprecated.

## How to run, test and deploy

```bash
cd step-01-hello-world
npm install
npm run dev        # local server at http://localhost:8787/mcp
npm test           # Vitest in the Workers runtime: 20 concurrent greet calls, and a 404 for other paths
npm run typecheck  # wrangler types && tsc
npm run deploy     # wrangler deploy (needs `npx wrangler login` first)
```

Local testing: MCP Inspector (`npx @modelcontextprotocol/inspector@2.17.0`), transport Streamable HTTP, URL `http://localhost:8787/mcp`.

Clients: added as a custom connector in claude.ai with **No sign-in**, and in ChatGPT as a custom MCP server with **Authentication: None**. See `claude.png` and `chatgpt.png`.

## What I learned

- Under the 2026-07-28 spec there is no handshake. Every request carries its protocol version, client info and capabilities in `_meta`, plus `Mcp-Method` and `Mcp-Name` headers that must match the body.
- The handler refuses requests with no `Host` header (DNS-rebinding protection), so my tests send one.
- A new workers.dev subdomain needs about a minute before HTTPS works.

## Secrets

None in this step: no API keys, so there is no `.dev.vars`.
