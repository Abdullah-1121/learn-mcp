import "./zod";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { AuthEnv } from "./auth";
import { QUESTIONS, describeSchema, questionNameSchema, runQuery } from "./sales";

// The verified tenant for one request. userId and orgId come from the token;
// role is re-read from D1 before the MCP handler runs.
type Tenant = { userId: string; orgId: string; role: string };

// The DB URL is a Worker secret/binding. We read it from the Worker env.
function dbEnv() {
  return { DATABASE_URL: (env as unknown as { DATABASE_URL: string }).DATABASE_URL };
}

// The factory: called once PER REQUEST with the auth info we passed to the handler.
function createServer(ctx: McpRequestContext): McpServer {
  const tenant = ctx.authInfo?.extra?.props as Tenant | undefined;
  if (!tenant) throw new Error("The MCP request has no tenant context.");

  const server = new McpServer(
    { name: "learn-mcp-step-05", version: "1.0.0" },
    {
      instructions:
        "A company-scoped sales MCP server. Use describe_schema to see the normalized tables and keys. " +
        "Use answer_business_question for business metrics (pick a named question). Use compare_designs to show " +
        "why the old flat spreadsheet causes anomalies. Never ask for SQL; only named questions are allowed.",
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
    async () => ({
      content: [{ type: "text" as const, text: "The MCP server is running." }],
    }),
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
        const columns = await describeSchema(dbEnv());
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ scope: { orgId: tenant.orgId }, tables: columns }, null, 2) }],
        };
      } catch (error) {
        console.error("describe_schema error:", error);
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Could not read the schema right now. Try again in a moment." }],
        };
      }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer business question",
      description:
        "Answer a business question using a fixed, reviewed SQL query scoped to the signed-in company. " +
        "Pick one of the named questions; the server runs the matching parameterized query. " +
        "Never supply SQL. Questions: " + Object.keys(QUESTIONS).join(", ") + ".",
      inputSchema: z.object({
        question: questionNameSchema.describe("The named business question to answer."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question }) => {
      const def = QUESTIONS[question];
      try {
        const rows = await runQuery(dbEnv(), def.normalizedSql, [tenant.orgId]);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ question, label: def.label, orgId: tenant.orgId, rows }, null, 2),
            },
          ],
        };
      } catch (error) {
        console.error("answer_business_question error:", error);
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Could not answer that question right now. Try again in a moment." }],
        };
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare designs",
      description:
        "Compare the old flat spreadsheet (staging.flat_sales) with the normalized 3NF tables for the same named question. " +
        "Use this to explain anomalies (update/insert/delete), repeated data, and why normalization helps. " +
        "Read-only and scoped to the signed-in company for normalized data.",
      inputSchema: z.object({
        question: questionNameSchema.describe("The named question to compare across both designs."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question }) => {
      const def = QUESTIONS[question];
      try {
        const [flatRows, normalizedRows] = await Promise.all([
          runQuery(dbEnv(), def.flatSql),
          runQuery(dbEnv(), def.normalizedSql, [tenant.orgId]),
        ]);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  question,
                  label: def.label,
                  orgId: tenant.orgId,
                  flat: { table: "staging.flat_sales", rows: flatRows },
                  normalized: { tables: ["customers", "categories", "products", "orders", "order_items"], rows: normalizedRows },
                  anomaly_note: def.anomalyNote,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (error) {
        console.error("compare_designs error:", error);
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Could not compare the designs right now. Try again in a moment." }],
        };
      }
    },
  );

  // Admin-only: reads auth data (member list), never sales data.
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
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Forbidden: only an admin can list company members." }],
        };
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

      return {
        content: [{ type: "text" as const, text: JSON.stringify({ orgId: tenant.orgId, members: result.results ?? [] }, null, 2) }],
      };
    },
  );

  server.registerResource(
    "whoami",
    "whoami://me",
    {
      description: "The signed-in user's identity and company, read from the verified token and membership.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({ userId: tenant.userId, orgId: tenant.orgId, role: tenant.role }, null, 2),
        },
      ],
    }),
  );

  server.registerPrompt(
    "explain_schema",
    {
      title: "Explain schema",
      description: "Ask the model to explain the normalized sales schema and why it is in 3NF.",
    },
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              "Use describe_schema to inspect the sales tables, then explain each table, its keys, and how the design reaches 3NF. " +
              "Also explain why order_items keeps unit_price even though products has catalog_price.",
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "business_report",
    {
      title: "Business report",
      description: "Ask the model to answer a few business questions from the sales data.",
      argsSchema: z.object({
        focus: z.string().describe("What to focus on, for example revenue, customers, or products.").optional(),
      }),
    },
    async ({ focus }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              `Answer business questions for this company using answer_business_question. ` +
              `Start with monthly_revenue, then top_products, then best_customers` +
              (focus ? `, with extra focus on ${focus}.` : ".") +
              ` Summarize the results clearly.`,
          },
        },
      ],
    }),
  );

  return server;
}

const mcpHandler = createMcpHandler(createServer);

export default {
  async fetch(request, env, ctx) {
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
