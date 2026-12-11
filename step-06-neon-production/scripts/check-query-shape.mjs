import fs from "node:fs";

// Catches the planted-bug class: a business-table query missing tenant scoping.
// It fails if any SQL block that touches a tenant business table lacks an org_id
// / app.tenant_id reference. (RLS is the real backstop; this catches the bug the
// data matrix cannot.)
const src = fs.readFileSync(new URL("../src/sales.ts", import.meta.url), "utf8");

const businessTables = ["customers", "categories", "products", "orders", "order_items"];
// Grab template-literal SQL blocks (rough but good enough for our fixed-query file).
const sqlBlocks = [...src.matchAll(/`([\s\S]*?)`/g)].map((m) => m[1]);
const tableMentions = sqlBlocks.filter((s) => businessTables.some((t) => new RegExp(`\\b${t}\\b`).test(s)));

const problems = [];
for (const sql of tableMentions) {
  const lower = sql.toLowerCase();
  const touchesBusiness = businessTables.some((t) => lower.includes(t));
  if (!touchesBusiness) continue;
  // allow schema introspection query (information_schema only)
  if (lower.includes("information_schema")) continue;
  // allow staging-only compare flatSql blocks
  if (lower.includes("staging.flat_sales") && !businessTables.some((t) => lower.includes(` ${t} `) || lower.includes(`\n${t}`) || lower.includes(`join ${t}`))) continue;
  const hasTenantScope = lower.includes("org_id") || lower.includes("app.tenant_id") || lower.includes("current_setting('app.tenant_id'");
  if (!hasTenantScope) {
    problems.push(sql.trim().slice(0, 160));
  }
}

if (problems.length) {
  console.error("FAIL: business SQL missing tenant scope (org_id / app.tenant_id):");
  for (const p of problems) console.error("- " + p.replace(/\s+/g, " "));
  process.exit(1);
}
console.log(`ok  ${tableMentions.length} SQL blocks inspected; all business-table queries include tenant scoping.`);
console.log("note: this catches the 'no org_id in WHERE' bug that the RLS data matrix cannot catch (RLS still hides rows).");
