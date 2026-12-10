import { exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAuthSchema, seedTenant, type TestTenant } from "./auth-helpers";
import { QUESTIONS, questionNameSchema } from "../src/sales";

vi.mock("../src/sales", async () => {
  const actual = await vi.importActual<typeof import("../src/sales")>("../src/sales");
  return {
    ...actual,
    runQuery: vi.fn(async (_env: unknown, sql: string, params: unknown[] = []) => {
      // Marker result so tests can confirm which SQL/params were used without a real Postgres.
      return [{ marker: "ok", params, sql: sql.slice(0, 40) }];
    }),
    describeSchema: vi.fn(async () => [
      { table_name: "customers", column_name: "org_id", data_type: "text", is_nullable: "NO", constraint_type: "PRIMARY KEY" },
      { table_name: "orders", column_name: "order_id", data_type: "bigint", is_nullable: "NO", constraint_type: "PRIMARY KEY" },
    ]),
  };
});

// Every 2026-07-28 request carries its own protocol version, client info and capabilities.
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: any };

let admin: TestTenant;
let member: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  await ensureAuthSchema();
  admin = await seedTenant({ name: "Admin User", email: `admin-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Karachi Foods" });
  member = await seedTenant({ name: "Member User", email: `member-${crypto.randomUUID()}@example.com`, role: "member", orgId: admin.orgId });
  other = await seedTenant({ name: "Other User", email: `other-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Lahore Traders" });
});

beforeEach(() => {
  vi.clearAllMocks();
});

async function send(method: string, params: Record<string, unknown>, name?: string, token?: string): Promise<Response> {
  return exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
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

async function rpc(token: string, method: string, params: Record<string, unknown>, name?: string): Promise<{ result?: any; error?: { code: number; message: string } }> {
  const response = await send(method, params, name, token);
  expect(response.status).toBe(200);
  return response.json();
}

async function callTool(token: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await rpc(token, "tools/call", { name, arguments: args }, name)).result;
}

describe("MCP auth", () => {
  it("refuses /mcp without a token and points the client at the protected-resource metadata", async () => {
    const response = await send("tools/list", {});
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata");
  });
});

describe("sales tools", () => {
  it("lists the sales tools (and no notes tools)", async () => {
    const result = (await rpc(admin.token, "tools/list", {})).result;
    const names = result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("describe_schema");
    expect(names).toContain("answer_business_question");
    expect(names).toContain("compare_designs");
    expect(names).not.toContain("create_note");
    expect(names).not.toContain("list_notes");
  });

  it("describe_schema returns schema scoped to the signed-in company", async () => {
    const result = await callTool(admin.token, "describe_schema", {});
    const text = result.content[0].text;
    expect(text).toContain(admin.orgId);
    expect(text).toContain("customers");
  });

  it("answer_business_question runs a fixed query scoped to the signed-in company", async () => {
    const result = await callTool(admin.token, "answer_business_question", { question: "monthly_revenue" });
    const text = result.content[0].text;
    expect(text).toContain(admin.orgId);
    expect(text).toContain("monthly_revenue");
    // The mock captures the params; orgId must be passed.
    const { runQuery } = await import("../src/sales");
    expect(vi.mocked(runQuery)).toHaveBeenCalled();
    const calls = vi.mocked(runQuery).mock.calls;
    const last = calls[calls.length - 1];
    expect(last[2]).toEqual([admin.orgId]);
  });

  it("scopes normalized data to the caller's own company (not another tenant)", async () => {
    const result = await callTool(other.token, "answer_business_question", { question: "best_customers" });
    const text = result.content[0].text;
    expect(text).toContain(other.orgId);
    expect(text).not.toContain(admin.orgId);
  });

  it("compare_designs returns flat and normalized results with an anomaly note", async () => {
    const result = await callTool(member.token, "compare_designs", { question: "orders_by_city" });
    const text = result.content[0].text;
    const parsed = JSON.parse(text);
    expect(parsed.flat.table).toBe("staging.flat_sales");
    expect(parsed.normalized.tables).toContain("customers");
    expect(parsed.anomaly_note.length).toBeGreaterThan(20);
    expect(parsed.orgId).toBe(member.orgId);
  });

  it("rejects unknown question names (no arbitrary SQL)", async () => {
    const result = await callTool(admin.token, "answer_business_question", { question: "DROP TABLE customers; --" } as any);
    // Zod/MCP validation should reject it.
    expect(result.isError).toBe(true);
  });
});

describe("question catalog", () => {
  it("exposes exactly ten named questions", () => {
    expect(Object.keys(QUESTIONS)).toHaveLength(10);
  });

  it("accepts only known question names", () => {
    expect(questionNameSchema.safeParse("monthly_revenue").success).toBe(true);
    expect(questionNameSchema.safeParse("drop table customers").success).toBe(false);
  });

  it("every question has normalized and flat SQL", () => {
    for (const [name, def] of Object.entries(QUESTIONS)) {
      expect(def.normalizedSql, name).toContain("$1");
      expect(def.flatSql.toLowerCase(), name).toContain("staging.flat_sales");
      expect(def.anomalyNote.length, name).toBeGreaterThan(20);
    }
  });
});
