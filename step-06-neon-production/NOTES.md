# Step 06 Notes

**Live MCP URL:** https://learn-mcp-step-06.abdxaka.workers.dev/mcp

## What changed
- Copied step-05 into `step-06-neon-production` and renamed the Worker to `learn-mcp-step-06` (new D1 auth DB).
- Added Hyperdrive binding (`HYPERDRIVE`). A temporary `DATABASE_URL` fallback was used during cutover and then removed: the Worker now reaches Neon only through Hyperdrive and holds no connection string (`DATABASE_URL` in `.dev.vars` is used only by the owner-role scripts). Hyperdrive config created with caching disabled (tenant is set per-transaction; a cache that ignores that could leak rows across companies).
- Neon branches used: `step-06` (prod) and `step-06-dev` (dev). Migrations 001–006 applied to both.
- Two roles: owner runs migrations; `mcp_connector` (NOBYPASSRLS, least privilege: SELECT on business tables/staging, INSERT on orders/order_items, no DDL/TRUNCATE/DELETE/UPDATE) is for the Worker/Hyperdrive.
- New tools: `list_orders` (filters + cursor pagination + small summary), `get_sales_summary` (month/product/customer totals), `create_order` (validated, transactional, copies catalog price into `unit_price`). `compare_designs` kept (sequential queries).
- RLS: ENABLE + FORCE on `customers,categories,products,orders,order_items` with a `tenant_isolation` policy (`USING` + `WITH CHECK` on `current_setting('app.tenant_id', true)`, fail closed when unset). `staging.flat_sales` remains shared demo (no org_id/RLS).
- `forTenant()` opens a transaction and sets `set_config('app.tenant_id', $1, true)` (transaction-local) so tenant cannot leak across pooled requests.

## RLS / gap evidence
- `npm run db:check-rls` (`scripts/check-rls.mjs`): confirms RLS enabled+forced, policies have USING+WITH CHECK, `mcp_connector` has NOBYPASSRLS, connector lacks TRUNCATE/DELETE/UPDATE, and (as a NOBYPASSRLS role) data matrix shows org A sees own rows, org B sees 0 rows on every business table, no tenant set returns 0 rows (fail closed), and cross-tenant insert is blocked by WITH CHECK.
- `npm run db:check-shape` (`scripts/check-query-shape.mjs`): static check that business-table SQL includes tenant scoping (`org_id` / `app.tenant_id`).
- `npm run db:check-planted` (`scripts/check-planted-bugs.mjs`): planted-bug proof.

## Planted bugs (prompt 6) — which check catches which
1. **Policy with `WITH CHECK true`** (bad write policy): caught by the RLS/policy check. The planted-bug script shows a cross-tenant INSERT succeeds under the bad policy and is blocked by the correct `WITH CHECK (org_id = current_setting('app.tenant_id', true))`.
2. **Query outside `forTenant` (no tenant set)**: caught by the fail-closed RLS behavior. With no `app.tenant_id` set, `current_setting(..., true)` is null so the policy matches no rows / blocks writes; the script shows 0 rows returned.
3. **Tool query with no `org_id` in its WHERE clause**: **NOT caught by the RLS data matrix** because RLS still filters rows by the transaction tenant (the row is hidden anyway). **Caught by the query-shape check** (`scripts/check-query-shape.mjs`), which fails if a business-table query lacks tenant scoping. This is why we keep both: RLS as the DB backstop, and query-shape/code review checks for defense in depth.

## Deploy and client testing (11 Dec 2026)
- Deployed to https://learn-mcp-step-06.abdxaka.workers.dev/mcp. Production bindings: `AUTH_DB` (D1) and `HYPERDRIVE` only; secrets are `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (no `DATABASE_URL` secret).
- Hyperdrive config `learn-mcp-step-06`: user `mcp_connector`, caching disabled.
- Smoke test: `/mcp` without a token returns 401 with the protected-resource metadata; GitHub sign-in uses the step-06 callback.
- Seeded my signed-in company with `npm run db:seed-company -- <org_id>` (8 customers, 9 products, 28 orders).
- Claude: `claude.png` (list orders), `claude-2.png` (monthly sales summary), `claude-3.png` (create order #1029, asked me for customer/product/date first).
- ChatGPT: `chatgpt.png` (page 1, 10 orders), `chatgpt-4.png` (page 2 via cursor: starts at 1018 right after page 1 ended at 1019, no gaps or repeats), `chatgpt-2.png` (monthly summary), `chatgpt-3.png` (create order #1030, then confirmed it with `list_orders`).
- Checked in Neon: orders 1029 and 1030 are stored under my company only, with the catalog `unit_price` (the model cannot set prices).
- Claude chose a large `limit` and got all orders in one page; ChatGPT used the default 10 and paged with `nextCursor`. The server caps `limit` at 50, the model picks the page size within it.
- After removing the fallback: typecheck, 20 tests and `db:check-shape` pass; redeployed.

## Known limitation
- `create_order` numbers a new order as `MAX(order_id) + 1` for the company. Two orders created at the same moment could collide on the primary key; one would fail with a clear error (no data is lost or mixed). A per-company sequence would fix it later.

## Still to do
- Optional: a Claude paging screenshot (`claude-4.png`, "list my orders 5 at a time, then the next page").
- Reflection (below), then review, commit and tag `step-06-done` in GitHub Desktop.

## Reflection
- **What I learned:** row-level security makes the database itself keep companies apart, so even a buggy query can't show another company's rows. I also learned that every Worker has its own secrets: a secret set on one Worker doesn't exist for any other.
- **What was hard and how I got past it:** MCP sign-in kept failing after deploying, and I learned why the hard way: I had accidentally put my secrets (`BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) on the wrong Worker, so `learn-mcp-step-06` was running without them. I fixed it by putting the secrets on the right Worker and checking them with `wrangler secret list`. Now I run secret commands from inside the step's own folder and check the Worker name in the output before I trust it.
- **What I will learn next on my own:** Step 07, multi-tenancy: how one tenant module resolves the company once per request and how a cross-tenant test suite proves no company can see another's data.
