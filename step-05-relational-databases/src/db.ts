import pg from "pg";

const { Client } = pg;

export type DbEnv = {
  DATABASE_URL: string;
};

// Creates one Postgres client for a request. Call connect() before using it and
// end() when the work is done. Step 6 will replace this with Hyperdrive.
export function createDbClient(env: DbEnv) {
  const client = new Client({
    connectionString: env.DATABASE_URL,
    // Keep the connection short-lived; Workers handle one request at a time.
    connectionTimeoutMillis: 5_000,
  });

  // A dropped connection would otherwise become an unhandled error. Attaching a
  // listener makes the failure visible in logs instead of crashing the isolate.
  client.on("error", (error) => {
    console.error("Neon connection error:", error.message);
  });

  return client;
}
