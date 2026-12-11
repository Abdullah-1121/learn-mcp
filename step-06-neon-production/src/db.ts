import pg from "pg";

const { Client } = pg;

export type DbEnv = {
  // The Worker reaches Neon only through Hyperdrive, as the least-privilege
  // connector role. It holds no connection string of its own.
  HYPERDRIVE: { connectionString: string };
};

// Creates one Postgres client for a request. Hyperdrive holds the real
// connection pool, so a fresh client per request is cheap. Callers must
// connect() before use and end() when done.
export function createDbClient(env: DbEnv) {
  const client = new Client({
    connectionString: env.HYPERDRIVE.connectionString,
    // Keep the connection short-lived; Workers handle one request at a time.
    connectionTimeoutMillis: 5_000,
  });

  // A dropped connection would otherwise become an unhandled error. Attaching a
  // listener makes the failure visible in logs instead of crashing the isolate.
  client.on("error", (error) => {
    console.error("Database connection error:", error.message);
  });

  return client;
}

export type Tenant = { userId: string; orgId: string; role: string };

// Runs `fn` inside a transaction with the tenant set for that transaction only.
// The org comes from the verified token (never from tool input). set_config's
// third argument `true` makes it LOCAL to this transaction, so a pooled
// connection never leaks one company's setting to the next request.
export async function forTenant<T>(env: DbEnv, tenant: Tenant, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = createDbClient(env);
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.orgId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}
