import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ensureAuthSchema, seedTenant, type TestTenant } from "./auth-helpers";

// Every 2026-07-28 request carries its own protocol version, client info and capabilities (no handshake).
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

// any: structuredContent has a different shape per tool, and each test reads only the fields it checks.
type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: any };

let admin: TestTenant;
let member: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  await ensureAuthSchema();
  admin = await seedTenant({ name: "Admin User", email: `admin-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Karachi Foods" });
  // member is in the same company as admin, so the admin tool has two rows to show.
  member = await seedTenant({ name: "Member User", email: `member-${crypto.randomUUID()}@example.com`, role: "member", orgId: admin.orgId });
  // other is in a different company, which proves both the user and company parts of the KV prefix.
  other = await seedTenant({ name: "Other User", email: `other-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Lahore Traders" });
});

// Send one raw MCP request to the Worker. No token means the auth guard should refuse it.
async function send(method: string, params: Record<string, unknown>, name?: string, token?: string): Promise<Response> {
  return exports.default.fetch(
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
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } }),
    }),
  );
}

// any: each method returns a different result shape, and each test reads only the fields it checks.
// Send one authenticated MCP request and return its JSON-RPC result.
async function rpc(token: string, method: string, params: Record<string, unknown>, name?: string): Promise<{ result?: any; error?: { code: number; message: string } }> {
  const response = await send(method, params, name, token);
  expect(response.status).toBe(200);
  return response.json();
}

// Send one tools/call request and return the tool's result.
async function callTool(token: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await rpc(token, "tools/call", { name, arguments: args }, name)).result;
}

const createdId = (result: ToolResult): string => result.structuredContent.id;

describe("MCP auth", () => {
  it("refuses /mcp without a token and points the client at the protected-resource metadata", async () => {
    const response = await send("tools/list", {});
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata");
  });
});

describe("notes tools", () => {
  it("creates, lists, reads and deletes a note across separate requests", async () => {
    const created = await callTool(admin.token, "create_note", { account: "Karachi Foods", title: "Wants a price list", body: "Called Ali. Send the price list on Friday." });
    const id = createdId(created);

    // Each call below is a new request with a fresh McpServer: the note survives only because it is in KV.
    const list = (await callTool(admin.token, "list_notes", {})).structuredContent;
    expect(list.notes).toContainEqual(expect.objectContaining({ id, account: "Karachi Foods", title: "Wants a price list" }));

    const note = (await callTool(admin.token, "get_note", { id })).structuredContent;
    expect(note.body).toBe("Called Ali. Send the price list on Friday.");

    expect((await callTool(admin.token, "delete_note", { id })).structuredContent).toEqual({ deletedId: id });
    expect((await callTool(admin.token, "get_note", { id })).isError).toBe(true);
  });

  it("returns a recoverable error, pointing to list_notes, for an unknown id", async () => {
    const result = await callTool(admin.token, "delete_note", { id: crypto.randomUUID() });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("list_notes");
  });

  it("hides a KV failure behind a message the model can act on", async () => {
    // Pretend Cloudflare KV is down for this one test.
    const spy = vi.spyOn(env.NOTES, "get").mockRejectedValue(new Error("KV GET failed: 503 internal-host-xyz"));
    const result = await callTool(admin.token, "get_note", { id: crypto.randomUUID() });
    spy.mockRestore();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("try again");
    expect(result.content[0].text).not.toContain("internal-host-xyz");
  });

  it("asks before saving a note similar to an existing one on the same account", async () => {
    // The real duplicate from testing in Claude and ChatGPT.
    const first = await callTool(admin.token, "create_note", { account: "Karachi Foods", title: "Ali wants a price list on Friday", body: "Called Ali." });
    expect(first.isError).toBeFalsy();

    const similar = { account: "karachi foods", title: "Ali requested a price list on Friday", body: "Called Ali again." };
    const blocked = await callTool(admin.token, "create_note", similar);
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0].text).toContain("allowDuplicate");

    // A different topic on the same account is not similar, so it saves straight away.
    const different = await callTool(admin.token, "create_note", { account: "Karachi Foods", title: "Invoice 1042 is overdue", body: "Remind them." });
    expect(different.isError).toBeFalsy();

    // After the user confirms, the second call saves it.
    const confirmed = await callTool(admin.token, "create_note", { ...similar, allowDuplicate: true });
    expect(confirmed.isError).toBeFalsy();
    expect(confirmed.structuredContent.id).toBeTruthy();
  });

  it("keeps 20 concurrent creates separate", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Note ${i + 1}`);
    const results = await Promise.all(titles.map((title) => callTool(admin.token, "create_note", { account: "Lahore Traders", title, body: "Test" })));
    const ids = new Set(results.map(createdId));
    expect(ids.size).toBe(20);
  });

  it("returns 404 for paths other than /mcp", async () => {
    const response = await exports.default.fetch(new Request("http://localhost/hello"));
    expect(response.status).toBe(404);
  });
});

describe("tenant isolation", () => {
  it("does not list or read another user's note", async () => {
    const id = createdId(await callTool(admin.token, "create_note", { account: "Multan Mills", title: "Private note", body: "Only the owner and their company may see this." }));
    const uri = `note://${id}`;

    const list = (await callTool(other.token, "list_notes", {})).structuredContent;
    expect(list.notes).not.toContainEqual(expect.objectContaining({ id }));

    const read = await callTool(other.token, "get_note", { id });
    expect(read.isError).toBe(true);

    const resources = await rpc(other.token, "resources/list", {});
    expect(resources.result.resources).not.toContainEqual(expect.objectContaining({ uri }));
  });

  it("only lets a company admin list company members", async () => {
    const denied = await callTool(member.token, "list_company_members", {});
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toContain("admin");

    const allowed = await callTool(admin.token, "list_company_members", {});
    expect(allowed.isError).toBeFalsy();
    expect(allowed.structuredContent.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: admin.userId, role: "admin" }),
        expect.objectContaining({ userId: member.userId, role: "member" }),
      ]),
    );
  });

  it("re-reads the role from D1 on every request", async () => {
    try {
      expect((await callTool(admin.token, "list_company_members", {})).isError).toBeFalsy();

      await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "userId" = ? AND "organizationId" = ?')
        .bind("member", admin.userId, admin.orgId)
        .run();

      // The token is unchanged: the next request must see the new role.
      expect((await callTool(admin.token, "list_company_members", {})).isError).toBe(true);
    } finally {
      await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "userId" = ? AND "organizationId" = ?')
        .bind("admin", admin.userId, admin.orgId)
        .run();
    }
  });
});

describe("notes as resources", () => {
  it("lists a new note as a note:// resource and reads its text", async () => {
    const id = createdId(await callTool(admin.token, "create_note", { account: "Multan Mills", title: "Needs 200 bags by Monday", body: "Confirm the truck." }));
    const uri = `note://${id}`;

    const list = await rpc(admin.token, "resources/list", {});
    expect(list.result.resources).toContainEqual(expect.objectContaining({ uri, name: "Needs 200 bags by Monday", mimeType: "text/plain" }));

    const read = await rpc(admin.token, "resources/read", { uri }, uri);
    expect(read.result.contents[0]).toMatchObject({ uri, mimeType: "text/plain" });
    expect(read.result.contents[0].text).toContain("Confirm the truck.");
  });

  it("answers 'not found' (never empty contents) for an unknown or malformed id", async () => {
    for (const uri of [`note://${crypto.randomUUID()}`, "note://not-a-uuid"]) {
      const read = await rpc(admin.token, "resources/read", { uri }, uri);
      expect(read.result).toBeUndefined();
      expect(read.error?.code).toBe(-32602);
    }
  });
});

describe("summarize_notes prompt", () => {
  it("builds a message that names the tag and tells the model to use the notes tools", async () => {
    const got = await rpc(admin.token, "prompts/get", { name: "summarize_notes", arguments: { tag: "Karachi Foods" } }, "summarize_notes");
    const text: string = got.result.messages[0].content.text;
    expect(got.result.messages[0].role).toBe("user");
    expect(text).toContain('"Karachi Foods"');
    expect(text).toContain("list_notes");
  });

  it("works without a tag", async () => {
    const got = await rpc(admin.token, "prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes");
    expect(got.result.messages[0].content.text).not.toContain("Only include");
  });
});
