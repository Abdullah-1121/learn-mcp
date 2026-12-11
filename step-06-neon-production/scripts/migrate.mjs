import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;

// Applies numbered SQL files in db/migrations/ once, in order, and records each
// one in schema_migrations. This keeps every database (local dev branch, fresh
// branch, production branch) in the same state.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../db/migrations");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Missing DATABASE_URL. Put it in .dev.vars or your environment.");
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });
client.on("error", (error) => {
  // A dropped connection would otherwise become an unhandled error. Log it so
  // the failure is visible; the script will still exit with a non-zero code.
  console.error("Database connection error:", error.message);
});

async function main() {
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(migrationsDir))
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort();

  if (files.length === 0) {
    console.log("No migration files found in db/migrations/.");
    return;
  }

  const applied = await client.query("SELECT name FROM schema_migrations ORDER BY name");
  const appliedNames = new Set(applied.rows.map((row) => row.name));

  let count = 0;
  for (const file of files) {
    if (appliedNames.has(file)) {
      console.log(`skip  ${file}`);
      continue;
    }

    const sql = await readFile(path.join(migrationsDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`apply ${file}`);
      count += 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }

  if (count === 0) {
    console.log("Database is already up to date.");
  } else {
    console.log(`Applied ${count} migration(s).`);
  }
}

main()
  .catch((error) => {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => {});
  });
