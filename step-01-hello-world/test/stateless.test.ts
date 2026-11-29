import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Every 2026-07-28 request carries its own protocol version, client info and capabilities (no handshake).
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

// Send one tools/call request to the Worker and return the tool's text answer.
async function callTool(name: string, args: Record<string, unknown>, id: number): Promise<string> {
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        // Real clients always send Host; the MCP handler refuses requests without it (DNS-rebinding protection).
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args, _meta: META },
      }),
    }),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: { content: { text: string }[] } };
  return body.result.content[0].text;
}

describe("stateless server", () => {
  it("answers 20 concurrent greet calls, each with its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person${i + 1}`);

    // Fire all 20 requests at once (Promise.all), not one after another.
    const answers = await Promise.all(names.map((name, i) => callTool("greet", { name }, i + 1)));

    answers.forEach((answer, i) => {
      expect(answer).toBe(`Hello, ${names[i]}! Welcome to Stockroom.`);
    });
  });

  it("returns 404 for paths other than /mcp", async () => {
    const response = await exports.default.fetch(new Request("http://localhost/hello"));
    expect(response.status).toBe(404);
  });
});
