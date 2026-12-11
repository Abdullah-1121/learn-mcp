import "./zod";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { AuthEnv } from "./auth";
import {
  COMPARE_QUESTIONS,
  NotFoundError,
  ValidationError,
  compareDesigns,
  createOrder,
  createOrderInputSchema,
  describeSchema,
  getSalesSummary,
  listOrders,
  listOrdersInputSchema,
  questionNameSchema,
  salesSummaryInputSchema,
} from "./sales";
import type { DbEnv, Tenant } from "./db";

function dbEnv(): DbEnv {
  // Hyperdrive only: the Worker never reads a raw DATABASE_URL.
  return { HYPERDRIVE: env.HYPERDRIVE };
}

function toolError(error: unknown, fallback: string) {
  if (error instanceof NotFoundError || error instanceof ValidationError) {
    return { isError: true as const, content: [{ type: "text" as const, text: error.message }] };
  }
  if (error instanceof Error && error.message === "Invalid cursor.") {
    return { isError: true as const, content: [{ type: "text" as const, text: "The cursor is not valid. Start from the first page again." }] };
  }
  console.error("Tool error:", error instanceof Error ? error.message : String(error));
  return { isError: true as const, content: [{ type: "text" as const, text: fallback }] };
}

function createServer(ctx: McpRequestContext): McpServer {
  const tenant = ctx.authInfo?.extra?.props as Tenant | undefined;
  if (!tenant) throw new Error("The MCP request has no tenant context.");

  const server = new McpServer(
    { name: "learn-mcp-step-06", version: "1.0.0" },
    {
      instructions:
        "A company-scoped sales MCP server. Use describe_schema to see the tables. " +
        "Use list_orders to page through orders (filters + cursor). Use get_sales_summary for totals by month/product/customer. " +
        "Use create_order to record a new order (validated, transactional). Use compare_designs to explain flat vs normalized design. " +
        "Never ask for SQL; all queries are fixed and tenant-scoped.",
    },
  );

  server.registerTool(
    "health_check",
    {
      title: "Health check",
      description: "Check whether the MCP server is running.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ({ content: [{ type: "text" as const, text: "The MCP server is running." }] }),
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe schema",
      description:
        "Show the sales database schema (tables, columns, data types, and keys). " +
        "Use this first when the user asks how the data is designed or what tables exist.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const columns = await describeSchema(dbEnv(), tenant);
        return { content: [{ type: "text" as const, text: JSON.stringify({ scope: { orgId: tenant.orgId }, columns }, null, 2) }] };
      } catch (error) {
        return toolError(error, "Could not read the schema right now. Try again in a moment.");
      }
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List orders for the signed-in company with filters and cursor pagination. " +
        "Returns a page of orders, a nextCursor when more rows exist, and a small summary. " +
        "Use the cursor to fetch the next page.",
      inputSchema: listOrdersInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const result = await listOrders(dbEnv(), tenant, input);
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      } catch (error) {
        return toolError(error, "Could not list orders right now. Try again in a moment.");
      }
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Get sales totals grouped by month, product, or customer for the signed-in company. " +
        "Returns compact aggregate rows (not raw order lines) so the answer fits in context.",
      inputSchema: salesSummaryInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const result = await getSalesSummary(dbEnv(), tenant, input);
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      } catch (error) {
        return toolError(error, "Could not compute the sales summary right now. Try again in a moment.");
      }
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create order",
      description:
        "Create a new order for an existing customer in the signed-in company. " +
        "Validates input and inserts the order and its lines in one transaction. " +
        "The sale price is copied from the product's current catalog price at creation time.",
      inputSchema: createOrderInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      try {
        const result = await createOrder(dbEnv(), tenant, input);
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      } catch (error) {
        return toolError(error, "Could not create the order right now. Check the ids and try again.");
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare designs",
      description:
        "Compare the old flat spreadsheet (staging.flat_sales) with the normalized 3NF tables for the same named question. " +
        "Use this to explain anomalies (update/insert/delete), repeated data, and why normalization helps.",
      inputSchema: z.object({
        question: questionNameSchema.describe("The named question to compare across both designs."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question }) => {
      try {
        const result = await compareDesigns(dbEnv(), tenant, question);
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      } catch (error) {
        return toolError(error, "Could not compare the designs right now. Try again in a moment.");
      }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "List the people in your company with their role. Only a company admin can use this tool.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (tenant.role !== "admin") {
        return { isError: true, content: [{ type: "text" as const, text: "Forbidden: only an admin can list company members." }] };
      }
      const result = await env.AUTH_DB
        .prepare(
          `SELECT m.userId as user_id, u.name as name, u.email as email, m.role as role
           FROM member m JOIN user u ON u.id = m.userId
           WHERE m.organizationId = ?1
           ORDER BY m.createdAt ASC`,
        )
        .bind(tenant.orgId)
        .all<{ user_id: string; name: string; email: string; role: string }>();
      return { content: [{ type: "text" as const, text: JSON.stringify({ orgId: tenant.orgId, members: result.results ?? [] }, null, 2) }] };
    },
  );

  server.registerResource(
    "whoami",
    "whoami://me",
    { description: "The signed-in user's identity and company, read from the verified token and membership.", mimeType: "application/json" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ userId: tenant.userId, orgId: tenant.orgId, role: tenant.role }, null, 2) }],
    }),
  );

  server.registerPrompt(
    "sales_report",
    {
      title: "Sales report",
      description: "Ask the model to summarize sales for this company.",
      argsSchema: z.object({ focus: z.string().describe("What to focus on, for example revenue, customers, or products.").optional() }),
    },
    async ({ focus }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              `Use get_sales_summary and list_orders for this company. ` +
              `Start with monthly revenue, then top products/customers` +
              (focus ? `, with extra focus on ${focus}.` : ".") +
              ` Summarize clearly and keep numbers grounded in tool results.`,
          },
        },
      ],
    }),
  );

  return server;
}

const mcpHandler = createMcpHandler(createServer);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/auth" || pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      const { createAuth } = await import("./auth");
      return createAuth(env as AuthEnv).handler(request);
    }

    if (pathname === "/login") {
      const { loginPage } = await import("./pages");
      return new Response(loginPage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (pathname === "/consent") {
      const { consentPage } = await import("./pages");
      return new Response(consentPage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (pathname === "/mcp") {
      const [{ createAuth }, { requireMcpAuth }] = await Promise.all([import("./auth"), import("@better-auth/mcp")]);
      const auth = createAuth(env as AuthEnv);
      const baseURL = env.BETTER_AUTH_URL.replace(/\/$/, "");
      const protectedFetch = requireMcpAuth(
        auth,
        async (mcpRequest, claims) => {
          const userId = typeof claims.sub === "string" ? claims.sub : undefined;
          const orgId = typeof claims.orgId === "string" ? claims.orgId : undefined;
          if (!userId || !orgId) {
            return Response.json({ error: "The access token has no company. Sign in again and choose a company." }, { status: 403 });
          }

          const membership = await env.AUTH_DB.prepare('SELECT "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ? LIMIT 1')
            .bind(userId, orgId)
            .first<{ role: string }>();
          if (!membership) {
            return Response.json({ error: "You are not a member of this company any more." }, { status: 403 });
          }

          const token = mcpRequest.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
          const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
          return mcpHandler.fetch(mcpRequest, {
            authInfo: {
              token,
              clientId: typeof claims.azp === "string" ? claims.azp : "unknown",
              scopes,
              resource: new URL(`${baseURL}/mcp`),
              expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
              extra: { props: { userId, orgId, role: membership.role } satisfies Tenant },
            },
          });
        },
        { resource: `${baseURL}/mcp` },
      );

      return protectedFetch(request);
    }

    return new Response("Not found. The MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
