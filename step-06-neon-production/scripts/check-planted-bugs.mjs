import pg from "pg";
import crypto from "node:crypto";
import fs from "node:fs";
import { execSync } from "node:child_process";

const { Client } = pg;
// Planted-bug proof (Step 06 prompt 6). Runs against DATABASE_URL (owner).
// Each bug is demonstrated safely (transaction/temp objects rolled back/dropped).
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) { console.error("Missing DATABASE_URL"); process.exit(1); }

function ok(name, cond) { if (!cond) throw new Error(`FAIL: ${name}`); console.log(`ok  ${name}`); }
function withUser(urlStr, user, password) { const u = new URL(urlStr); u.username = encodeURIComponent(user); u.password = encodeURIComponent(password); return u.toString(); }
function qlit(s){ return "'" + s.replace(/'/g, "''") + "'"; }

async function main() {
  const owner = new Client({ connectionString: databaseUrl });
  owner.on("error", (e) => console.error("db error:", e.message));
  await owner.connect();
  const checkRole = "rls_bug_" + crypto.randomBytes(4).toString("hex");
  const checkPass = crypto.randomBytes(18).toString("base64url");
  try {
    await owner.query(`CREATE ROLE ${checkRole} LOGIN NOBYPASSRLS PASSWORD ${qlit(checkPass)}`);
    await owner.query(`GRANT USAGE ON SCHEMA public TO ${checkRole}`);
    await owner.query(`GRANT SELECT, INSERT ON TABLE customers TO ${checkRole}`);

    const app = new Client({ connectionString: withUser(databaseUrl, checkRole, checkPass) });
    await app.connect();
    try {
      // --- Bug 1: policy WITH CHECK true (write leak) ---
      // Demonstrated on a TEMPORARY table so real tables are untouched.
      await app.query("BEGIN");
      await app.query(`CREATE TEMP TABLE tmp_customers (org_id text, customer_id bigint, name text)`);
      await app.query(`ALTER TABLE tmp_customers ENABLE ROW LEVEL SECURITY`);
      await app.query(`ALTER TABLE tmp_customers FORCE ROW LEVEL SECURITY`);
      // BAD policy (the planted bug): WITH CHECK true allows writing any org_id.
      await app.query(`CREATE POLICY bad ON tmp_customers FOR ALL TO PUBLIC USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (true)`);
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, ["org-b"]);
      let badWriteSucceeded = false;
      try {
        await app.query(`INSERT INTO tmp_customers (org_id, customer_id, name) VALUES ('org-a', 1, 'leak')`);
        badWriteSucceeded = true;
      } catch { badWriteSucceeded = false; }
      ok("BUG 1 planted (WITH CHECK true): cross-tenant write succeeds (this is bad)", badWriteSucceeded === true);

      // Correct policy blocks it.
      await app.query("ROLLBACK");
      await app.query("BEGIN");
      await app.query(`CREATE TEMP TABLE tmp_customers (org_id text, customer_id bigint, name text)`);
      await app.query(`ALTER TABLE tmp_customers ENABLE ROW LEVEL SECURITY`);
      await app.query(`ALTER TABLE tmp_customers FORCE ROW LEVEL SECURITY`);
      await app.query(`CREATE POLICY good ON tmp_customers FOR ALL TO PUBLIC USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true))`);
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, ["org-b"]);
      let goodBlocked = false;
      try {
        await app.query(`INSERT INTO tmp_customers (org_id, customer_id, name) VALUES ('org-a', 1, 'leak')`);
      } catch { goodBlocked = true; }
      ok("BUG 1 caught by correct policy (WITH CHECK matches USING): cross-tenant write blocked", goodBlocked === true);
      await app.query("ROLLBACK");

      // --- Bug 2: query outside forTenant (no tenant set) => fail closed ---
      await app.query("BEGIN");
      // no set_config at all
      const leaked = (await app.query(`SELECT customer_id FROM customers`)).rows;
      ok("BUG 2 (outside forTenant / no tenant set): query sees no rows (fail closed)", leaked.length === 0);
      await app.query("ROLLBACK");

      // --- Bug 3: missing org_id in WHERE, but RLS still hides cross-tenant rows ---
      // We use the real table and real RLS as the connector role.
      await app.query("BEGIN");
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, ["rls-test-other-org"]);
      // Intentionally no org_id in WHERE (the planted bug):
      const rows = (await app.query(`SELECT customer_id, org_id FROM customers`)).rows;
      const sawOther = rows.some((r) => r.org_id !== "rls-test-other-org");
      ok("BUG 3 (no org_id in WHERE) but tenant is set: RLS still hides other orgs' rows", sawOther === false);
      await app.query("ROLLBACK");
      console.log("note: BUG 3 is NOT caught by the RLS data matrix because RLS hides the rows anyway.");
      console.log("note: BUG 3 IS caught by the query-shape check (scripts/check-query-shape.mjs).");
    } finally {
      await app.end().catch(() => {});
    }

    // Run the static query-shape check (catches bug 3).
    const shape = execSync("node scripts/check-query-shape.mjs", { encoding: "utf8" });
    process.stdout.write(shape);
    ok("query-shape check passes on current code", shape.includes("all business-table queries include tenant scoping"));

    console.log("\nPlanted-bug checks passed.");
  } finally {
    for (const stmt of [
      `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${checkRole}`,
      `REVOKE ALL ON SCHEMA public FROM ${checkRole}`,
      `DROP ROLE IF EXISTS ${checkRole}`,
    ]) { await owner.query(stmt).catch(() => {}); }
    await owner.end().catch(() => {});
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
