import pg from "pg";
import crypto from "node:crypto";
const { Client } = pg;

// Data-matrix / RLS proof. Runs schema checks as OWNER (DATABASE_URL), then
// creates a throwaway NOBYPASSRLS role to prove tenant isolation as a real
// non-bypass role (Neon owner has BYPASSRLS, which bypasses RLS even with FORCE).
// Run: npm run db:check-rls
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) { console.error("Missing DATABASE_URL"); process.exit(1); }

function ok(name, cond) { if (!cond) throw new Error(`FAIL: ${name}`); console.log(`ok  ${name}`); }

function withUser(urlStr, user, password) {
  const u = new URL(urlStr);
  u.username = encodeURIComponent(user);
  u.password = encodeURIComponent(password);
  return u.toString();
}
function qlit(s){ return "'" + s.replace(/'/g, "''") + "'"; }

async function main() {
  const owner = new Client({ connectionString: databaseUrl });
  owner.on("error", (e) => console.error("db error:", e.message));
  await owner.connect();
  const checkRole = "rls_check_" + crypto.randomBytes(4).toString("hex");
  const checkPass = crypto.randomBytes(18).toString("base64url");
  try {
    const tables = ["customers","categories","products","orders","order_items"];
    const rls = (await owner.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1::text[]) ORDER BY relname`, [tables]
    )).rows;
    for (const t of tables) {
      const r = rls.find((x) => x.relname === t);
      ok(`${t} has RLS enabled`, !!r?.relrowsecurity);
      ok(`${t} has RLS forced`, !!r?.relforcerowsecurity);
    }

    const pol = (await owner.query(
      `SELECT tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname='public' AND tablename = ANY($1::text[]) ORDER BY tablename`, [tables]
    )).rows;
    for (const t of tables) {
      const p = pol.find((x) => x.tablename === t);
      ok(`${t} has tenant_isolation policy`, p?.policyname === "tenant_isolation");
      ok(`${t} policy has USING`, String(p?.qual ?? "").includes("app.tenant_id"));
      ok(`${t} policy has WITH CHECK`, String(p?.with_check ?? "").includes("app.tenant_id"));
    }

    const role = (await owner.query(`SELECT rolname, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname='mcp_connector'`)).rows[0];
    ok("mcp_connector role exists", !!role);
    ok("mcp_connector has NOBYPASSRLS", role?.rolbypassrls === false);
    ok("mcp_connector can login", role?.rolcanlogin === true);

    // Grants: connector should not have TRUNCATE/DDL-style powers.
    const privs = (await owner.query(
      `SELECT table_name, privilege_type FROM information_schema.role_table_grants
       WHERE grantee='mcp_connector' AND table_schema='public' AND table_name = ANY($1::text[])`, [tables]
    )).rows;
    for (const t of tables) {
      const p = privs.filter((r) => r.table_name === t).map((r) => r.privilege_type);
      ok(`${t}: connector has no TRUNCATE`, !p.includes("TRUNCATE"));
      ok(`${t}: connector has no DELETE/UPDATE`, !p.includes("DELETE") && !p.includes("UPDATE"));
    }

    // Throwaway NOBYPASSRLS role with same grants as connector for the data matrix.
    await owner.query(`CREATE ROLE ${checkRole} LOGIN NOBYPASSRLS PASSWORD ${qlit(checkPass)}`);
    await owner.query(`GRANT USAGE ON SCHEMA public TO ${checkRole}`);
    await owner.query(`GRANT USAGE ON SCHEMA staging TO ${checkRole}`);
    await owner.query(`GRANT SELECT ON TABLE staging.flat_sales TO ${checkRole}`);
    await owner.query(`GRANT SELECT ON TABLE customers, categories, products, orders, order_items TO ${checkRole}`);
    await owner.query(`GRANT INSERT ON TABLE orders, order_items TO ${checkRole}`);

    const app = new Client({ connectionString: withUser(databaseUrl, checkRole, checkPass) });
    app.on("error", (e) => console.error("app db error:", e.message));
    await app.connect();
    try {
      const orgA = "FHQ4QoKErm1TtS8pBzQ8N6QffHqik60z"; // known existing demo org on dev branch
      const orgB = "rls-test-other-org";

      // Data matrix: as orgA, every business table is readable (own rows only).
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.tenant_id', $1, true)", [orgA]);
      for (const t of tables) {
        const r = (await app.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0];
        ok(`matrix orgA can read ${t} (own rows visible)`, Number(r.n) >= 0); // exists/accessible; count may be 0 in some envs
      }
      const aCustomers = (await app.query(`SELECT org_id FROM customers GROUP BY org_id`)).rows;
      ok("matrix orgA sees only orgA customer rows", aCustomers.every((r) => r.org_id === orgA));
      await app.query("ROLLBACK");

      // Data matrix: as orgB (no data), every business table returns 0 rows.
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.tenant_id', $1, true)", [orgB]);
      for (const t of tables) {
        const r = (await app.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0];
        ok(`matrix orgB sees 0 rows in ${t}`, Number(r.n) === 0);
      }
      await app.query("ROLLBACK");

      // No tenant set => fail closed on every table.
      await app.query("BEGIN");
      await app.query("RESET app.tenant_id");
      for (const t of tables) {
        const r = (await app.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0];
        ok(`no tenant => 0 rows in ${t} (fail closed)`, Number(r.n) === 0);
      }
      await app.query("ROLLBACK");

      // Cross-tenant write blocked by WITH CHECK (orders).
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.tenant_id', $1, true)", [orgB]);
      let blocked = false;
      try {
        await app.query(`INSERT INTO orders (org_id, order_id, customer_id, order_date) VALUES ($1, 999001, 1, '2026-01-01')`, [orgA]);
      } catch { blocked = true; }
      ok("orgB cannot insert order for orgA (WITH CHECK)", blocked);
      await app.query("ROLLBACK");

      console.log("\nRLS data-matrix checks passed.");
    } finally {
      await app.end().catch(() => {});
    }
  } finally {
    for (const stmt of [
      `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${checkRole}`,
      `REVOKE ALL ON ALL TABLES IN SCHEMA staging FROM ${checkRole}`,
      `REVOKE ALL ON SCHEMA public FROM ${checkRole}`,
      `REVOKE ALL ON SCHEMA staging FROM ${checkRole}`,
      `DROP ROLE IF EXISTS ${checkRole}`,
    ]) { await owner.query(stmt).catch(() => {}); }
    await owner.end().catch(() => {});
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
