import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

// Every 2026-07-28 request carries its own protocol version, client info and capabilities (no handshake).
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

// any: structuredContent has a different shape per tool, and each test reads only the fields it checks.
type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: any };

// any: each method returns a different result shape, and each test reads only the fields it checks.
// Send one MCP request to the Worker. `name` goes in the Mcp-Name header: the tool or prompt name, or the resource URI.
async function rpc(method: string, params: Record<string, unknown>, name?: string): Promise<{ result?: any; error?: { code: number; message: string } }> {
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        // Real clients always send Host; the MCP handler refuses requests without it (DNS-rebinding protection).
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        ...(name ? { "Mcp-Name": name } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } }),
    }),
  );
  expect(response.status).toBe(200);
  return response.json();
}

// Send one tools/call request and return the tool's result.
async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await rpc("tools/call", { name, arguments: args }, name)).result;
}

const createdId = (result: ToolResult): string => result.structuredContent.id;

describe("notes tools", () => {
  it("creates, lists, reads and deletes a note across separate requests", async () => {
    const created = await callTool("create_note", { account: "Karachi Foods", title: "Wants a price list", body: "Called Ali. Send the price list on Friday." });
    const id = createdId(created);

    // Each call below is a new request with a fresh McpServer: the note survives only because it is in KV.
    const list = (await callTool("list_notes", {})).structuredContent;
    expect(list.notes).toContainEqual(expect.objectContaining({ id, account: "Karachi Foods", title: "Wants a price list" }));

    const note = (await callTool("get_note", { id })).structuredContent;
    expect(note.body).toBe("Called Ali. Send the price list on Friday.");

    expect((await callTool("delete_note", { id })).structuredContent).toEqual({ deletedId: id });
    expect((await callTool("get_note", { id })).isError).toBe(true);
  });

  it("returns a recoverable error, pointing to list_notes, for an unknown id", async () => {
    const result = await callTool("delete_note", { id: crypto.randomUUID() });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("list_notes");
  });

  it("hides a KV failure behind a message the model can act on", async () => {
    // Pretend Cloudflare KV is down for this one test.
    const spy = vi.spyOn(env.NOTES, "get").mockRejectedValue(new Error("KV GET failed: 503 internal-host-xyz"));
    const result = await callTool("get_note", { id: crypto.randomUUID() });
    spy.mockRestore();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("try again");
    expect(result.content[0].text).not.toContain("internal-host-xyz");
  });

  it("asks before saving a note similar to an existing one on the same account", async () => {
    // The real duplicate from testing in Claude and ChatGPT.
    const first = await callTool("create_note", { account: "Karachi Foods", title: "Ali wants a price list on Friday", body: "Called Ali." });
    expect(first.isError).toBeFalsy();

    const similar = { account: "karachi foods", title: "Ali requested a price list on Friday", body: "Called Ali again." };
    const blocked = await callTool("create_note", similar);
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0].text).toContain("allowDuplicate");

    // A different topic on the same account is not similar, so it saves straight away.
    const different = await callTool("create_note", { account: "Karachi Foods", title: "Invoice 1042 is overdue", body: "Remind them." });
    expect(different.isError).toBeFalsy();

    // After the user confirms, the second call saves it.
    const confirmed = await callTool("create_note", { ...similar, allowDuplicate: true });
    expect(confirmed.isError).toBeFalsy();
    expect(confirmed.structuredContent.id).toBeTruthy();
  });

  it("keeps 20 concurrent creates separate", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Note ${i + 1}`);
    const results = await Promise.all(titles.map((title) => callTool("create_note", { account: "Lahore Traders", title, body: "Test" })));
    const ids = new Set(results.map(createdId));
    expect(ids.size).toBe(20);
  });

  it("returns 404 for paths other than /mcp", async () => {
    const response = await exports.default.fetch(new Request("http://localhost/hello"));
    expect(response.status).toBe(404);
  });
});

describe("notes as resources", () => {
  it("lists a new note as a note:// resource and reads its text", async () => {
    const id = createdId(await callTool("create_note", { account: "Multan Mills", title: "Needs 200 bags by Monday", body: "Confirm the truck." }));
    const uri = `note://${id}`;

    const list = await rpc("resources/list", {});
    expect(list.result.resources).toContainEqual(expect.objectContaining({ uri, name: "Needs 200 bags by Monday", mimeType: "text/plain" }));

    const read = await rpc("resources/read", { uri }, uri);
    expect(read.result.contents[0]).toMatchObject({ uri, mimeType: "text/plain" });
    expect(read.result.contents[0].text).toContain("Confirm the truck.");
  });

  it("answers 'not found' (never empty contents) for an unknown or malformed id", async () => {
    for (const uri of [`note://${crypto.randomUUID()}`, "note://not-a-uuid"]) {
      const read = await rpc("resources/read", { uri }, uri);
      expect(read.result).toBeUndefined();
      expect(read.error?.code).toBe(-32602);
    }
  });
});

describe("summarize_notes prompt", () => {
  it("builds a message that names the tag and tells the model to use the notes tools", async () => {
    const got = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "Karachi Foods" } }, "summarize_notes");
    const text: string = got.result.messages[0].content.text;
    expect(got.result.messages[0].role).toBe("user");
    expect(text).toContain('"Karachi Foods"');
    expect(text).toContain("list_notes");
  });

  it("works without a tag", async () => {
    const got = await rpc("prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes");
    expect(got.result.messages[0].content.text).not.toContain("Only include");
  });
});
