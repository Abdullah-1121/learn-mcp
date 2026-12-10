// Import the Zod setup before Better Auth, the same way src/index.ts does.
// Without it, the test bundle can load two copies of Zod and throw ZodLazy.
import "../src/zod";
import { env } from "cloudflare:workers";
import { createAuth, type AuthEnv } from "../src/auth";
import migrationSql from "../migrations/0001_auth.sql?raw";

export const AUTH_BASE_URL = env.BETTER_AUTH_URL.replace(/\/$/, "");

export type TestTenant = {
  userId: string;
  orgId: string;
  name: string;
  email: string;
  role: "admin" | "member";
  token: string;
};

let ready: Promise<void> | undefined;
let auth: ReturnType<typeof createAuth> | undefined;

// The Workers test runtime starts with an empty local D1 database. Apply the
// same migration the Worker uses, once per test file.
async function prepare() {
  await env.AUTH_DB.exec(migrationSql);
  auth = createAuth(env as AuthEnv);
}

export async function ensureAuthSchema() {
  ready ??= prepare();
  return ready;
}

async function issueToken(userId: string, orgId: string) {
  if (!auth) throw new Error("Call ensureAuthSchema() before issuing a token.");
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub: userId,
        orgId,
        // requireMcpAuth requires azp; a real OAuth token gets it from the client.
        azp: "vitest-client",
        aud: `${AUTH_BASE_URL}/mcp`,
        // Better Auth resolves authContext.baseURL to the auth route ("/api/auth")
        // and the OAuth provider uses that value as the token issuer.
        iss: `${AUTH_BASE_URL}/api/auth`,
      },
    },
  });
  return token;
}

// Seed one user. Pass orgId to add a second person to an existing company.
// Tests use real rows, so the per-request membership lookup is exercised too.
export async function seedTenant(input: {
  name: string;
  email: string;
  role: "admin" | "member";
  orgName?: string;
  orgId?: string;
}): Promise<TestTenant> {
  await ensureAuthSchema();

  const userId = crypto.randomUUID();
  const orgId = input.orgId ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [];

  if (!input.orgId) {
    statements.push(
      env.AUTH_DB.prepare('INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES (?, ?, ?, ?)').bind(
        orgId,
        input.orgName ?? "Test company",
        `test-${orgId}`,
        now,
      ),
    );
  }

  statements.push(
    env.AUTH_DB.prepare('INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 1, ?, ?)').bind(
      userId,
      input.name,
      input.email,
      now,
      now,
    ),
    env.AUTH_DB.prepare('INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)').bind(
      crypto.randomUUID(),
      orgId,
      userId,
      input.role,
      now,
    ),
  );

  await env.AUTH_DB.batch(statements);

  return {
    userId,
    orgId,
    name: input.name,
    email: input.email,
    role: input.role,
    token: await issueToken(userId, orgId),
  };
}
