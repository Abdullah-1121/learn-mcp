import { exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAuthSchema, seedTenant, type TestTenant } from "./auth-helpers";
import { COMPARE_QUESTIONS, questionNameSchema } from "../src/sales";

vi.mock("../src/sales", async () => {
  const actual = await vi.importActual<typeof import("../src/sales")>("../src/sales");
  return {
    ...actual,
    describeSchema: vi.fn(async (_env: unknown, tenant: { orgId: string }) => [
      { table_name: "customers", column_name: "org_id", data_type: "text", is_nullable: "NO", constraint_type: "PRIMARY KEY" },
      { table_name: "orders", column_name: "order_id", data_type: "bigint", is_nullable: "NO", constraint_type: "PRIMARY KEY" },
    ]),
    listOrders: vi.fn(async (_env: unknown, tenant: { orgId: string }, input: any) => ({
      orders: [{ order_id: 1001, order_date: "2026-01-02", customer_id: 1, customer_name: "Amina", line_count: 2, units: 3, order_total: "1200.00" }],
      page: { limit: input.limit ?? 10, returned: 1, hasMore: false, nextCursor: null },
      summary: { returnedRevenue: "1200.00", returnedUnits: 3 },
      scope: { orgId: tenant.orgId },
    })),
    getSalesSummary: vi.fn(async (_env: unknown, tenant: { orgId: string }, input: any) => ({
      groupBy: input.groupBy,
      rows: [{ month: "2026-01", order_count: 2, units_sold: 5, revenue: "2000.00" }],
      scope: { orgId: tenant.orgId },
    })),
    createOrder: vi.fn(async (_env: unknown, tenant: { orgId: string }, input: any) => ({
      order: { orderId: 9999, customerId: input.customerId, orderDate: input.orderDate, lineCount: input.items.length, total: "500.00" },
      lines: input.items.map((i: any) => ({ productId: i.productId, quantity: i.quantity, unitPrice: "100.00", lineTotal: String(100 * i.quantity) + ".00", name: "Demo" })),
      scope: { orgId: tenant.orgId },
    })),
    compareDesigns: vi.fn(async (_env: unknown, tenant: { orgId: string }, question: string) => ({
      question,
      label: "label",
      orgId: tenant.orgId,
      flat: { table: "staging.flat_sales", rows: [{ marker: "flat" }] },
      normalized: { tables: ["customers", "categories", "products", "orders", "order_items"], rows: [{ marker: "norm" }] },
      anomaly_note: "This is a long enough anomaly note for the test.",
    })),
  };
});

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

type ToolResult = { isError?: boolean; content: { text: string }[] };

let admin: TestTenant;
let member: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  await ensureAuthSchema();
  admin = await seedTenant({ name: "Admin User", email: `admin-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Karachi Foods" });
  member = await seedTenant({ name: "Member User", email: `member-${crypto.randomUUID()}@example.com`, role: "member", orgId: admin.orgId });
  other = await seedTenant({ name: "Other User", email: `other-${crypto.randomUUID()}@example.com`, role: "admin", orgName: "Lahore Traders" });
});

beforeEach(() => { vi.clearAllMocks(); });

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

async function rpc(token: string, method: string, params: Record<string, unknown>, name?: string) {
  const response = await send(method, params, name, token);
  expect(response.status).toBe(200);
  return response.json() as Promise<{ result?: any; error?: { code: number; message: string } }>;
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
  it("lists the step-06 tools (and no notes tools)", async () => {
    const result = (await rpc(admin.token, "tools/list", {})).result;
    const names = result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("describe_schema");
    expect(names).toContain("list_orders");
    expect(names).toContain("get_sales_summary");
    expect(names).toContain("create_order");
    expect(names).toContain("compare_designs");
    expect(names).not.toContain("answer_business_question");
    expect(names).not.toContain("create_note");
  });

  it("describe_schema is scoped to the signed-in company", async () => {
    const result = await callTool(admin.token, "describe_schema", {});
    expect(result.content[0].text).toContain(admin.orgId);
    const { describeSchema } = await import("../src/sales");
    const last = vi.mocked(describeSchema).mock.calls.at(-1)!;
    expect(last[1]).toMatchObject({ orgId: admin.orgId });
  });

  it("list_orders passes tenant and filters", async () => {
    const result = await callTool(admin.token, "list_orders", { limit: 5, customerId: 1 });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.scope.orgId).toBe(admin.orgId);
    const { listOrders } = await import("../src/sales");
    const last = vi.mocked(listOrders).mock.calls.at(-1)!;
    expect(last[1]).toMatchObject({ orgId: admin.orgId });
    expect(last[2]).toMatchObject({ limit: 5, customerId: 1 });
  });

  it("get_sales_summary passes tenant and groupBy", async () => {
    const result = await callTool(member.token, "get_sales_summary", { groupBy: "month" });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.scope.orgId).toBe(member.orgId);
    expect(parsed.groupBy).toBe("month");
  });

  it("create_order passes tenant and validated input", async () => {
    const result = await callTool(admin.token, "create_order", {
      customerId: 1,
      orderDate: "2026-12-10",
      items: [{ productId: 2, quantity: 3 }],
    });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.scope.orgId).toBe(admin.orgId);
    expect(parsed.order.customerId).toBe(1);
    const { createOrder } = await import("../src/sales");
    const last = vi.mocked(createOrder).mock.calls.at(-1)!;
    expect(last[1]).toMatchObject({ orgId: admin.orgId });
  });

  it("scopes data to the caller's own company (not another tenant)", async () => {
    const result = await callTool(other.token, "list_orders", {});
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.scope.orgId).toBe(other.orgId);
    expect(parsed.scope.orgId).not.toBe(admin.orgId);
  });

  it("compare_designs returns flat and normalized results with an anomaly note", async () => {
    const result = await callTool(member.token, "compare_designs", { question: "orders_by_city" });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.flat.table).toBe("staging.flat_sales");
    expect(parsed.normalized.tables).toContain("customers");
    expect(parsed.anomaly_note.length).toBeGreaterThan(20);
    expect(parsed.orgId).toBe(member.orgId);
  });

  it("rejects unknown question names (no arbitrary SQL)", async () => {
    const result = await callTool(admin.token, "compare_designs", { question: "DROP TABLE customers; --" } as any);
    expect(result.isError).toBe(true);
  });

  it("rejects invalid create_order input", async () => {
    const result = await callTool(admin.token, "create_order", { customerId: -1, orderDate: "nope", items: [] } as any);
    expect(result.isError).toBe(true);
  });
});

describe("question catalog", () => {
  it("exposes exactly ten named questions", () => {
    expect(Object.keys(COMPARE_QUESTIONS)).toHaveLength(10);
  });

  it("accepts only known question names", () => {
    expect(questionNameSchema.safeParse("monthly_revenue").success).toBe(true);
    expect(questionNameSchema.safeParse("drop table customers").success).toBe(false);
  });

  it("every question has normalized and flat SQL", () => {
    for (const [name, def] of Object.entries(COMPARE_QUESTIONS)) {
      expect(def.normalizedSql, name).toContain("$1");
      expect(def.flatSql.toLowerCase(), name).toContain("staging.flat_sales");
      expect(def.anomalyNote.length, name).toBeGreaterThan(20);
    }
  });
});
