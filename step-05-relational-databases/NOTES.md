Live MCP URL: https://learn-mcp-step-05.abdxaka.workers.dev/mcp

# Step 05 - Relational Databases and Normal Forms (Neon)

## What this step does
- Keeps Better Auth + D1 for sign-in and company membership (auth data only).
- Moves business data to Neon Postgres.
- Replaces the Step 04 KV notes tools with read-only sales tools: `describe_schema`, `answer_business_question`, and `compare_designs`.
- Every sales query is scoped to the signed-in company (`org_id` from the verified token/membership, never from tool args).

## Setup I did
- Copied Step 04 into `step-05-relational-databases/` and renamed Worker/resources to `learn-mcp-step-05`.
- Created new D1 auth DB: `learn-mcp-step-05-auth` and applied auth migration locally/remotely.
- Added Neon `DATABASE_URL` to local `.dev.vars` (not committed).
- Added `pg` (node-postgres) and a migration runner (`npm run db:migrate`) that applies `db/migrations/*.sql` in order and records them in `schema_migrations`.
- Applied 4 migrations to the Neon `step-05` branch successfully.

## Normalization walkthrough (1NF -> 2NF -> 3NF)

### Flat starting point (`staging.flat_sales`)
Migration `001_staging_flat_sales.sql` loads a year of sales as one row per order line, like a spreadsheet export.

Problems in the flat table:
- **1NF problem (repeating group):** order `1006` has `product_name = "Basmati Rice 5kg, Cooking Oil 5L"` and order `1018` has two products in one cell.
- **Update anomaly:** Amina Khan appears as `Lahore` (early orders) and `Karachi` (later orders). Updating her city in one row can leave others stale.
- **Insert anomaly:** you can't store a new product/category without an order because order/customer columns are required in the same row.
- **Delete anomaly:** deleting a customer's only order rows would also delete the only record of that customer.

Example anomaly query (concept):
```sql
SELECT customer_name, customer_email, array_agg(DISTINCT customer_city) AS cities
FROM staging.flat_sales
GROUP BY customer_name, customer_email
HAVING COUNT(DISTINCT customer_city) > 1;
```

### 1NF (`002_first_normal_form.sql`)
**Rule:** each cell holds one value; no repeating groups.
**Breaks rule:** `staging.flat_sales.product_name` contains comma-separated products for orders 1006 and 1018.
**Fix:** split those rows into one row per product (`staging.flat_sales_1nf`).

### 2NF (`003_second_normal_form.sql`)
**Rule:** every non-key column depends on the whole key.
After 1NF, an order line is identified by `(order_id, product_name)`. But:
- `customer_name/email/city/order_date` depend on the order (not the product part of the line key).
- `category` depends on the product.

**Fix:** split into:
- `staging.orders_2nf` (one row per order/customer facts for that order)
- `staging.order_items_2nf` (one row per order line/product facts)

This removes partial dependencies, but customer facts still repeat across orders by the same person and category repeats across products.

### 3NF (`004_third_normal_form.sql`)
**Rule:** no non-key column depends on another non-key column.
**Fix:** create real tables where each fact lives once:
- `customers` (customer fact)
- `categories` (category fact)
- `products` (product fact, FK to category)
- `orders` (order fact, FK to customer)
- `order_items` (line fact, FK to order + product)

**Copy kept on purpose:** `order_items.unit_price` stores the price paid at sale time. This is intentionally denormalized (breaks strict 3NF) so old invoices do not change when `products.catalog_price` changes.

**Tenant safety:** every table has `org_id` and composite keys/foreign keys include `org_id` (for example `orders` PK `(org_id, order_id)`, and `order_items` FK `(org_id, order_id)` -> `orders`). This prevents cross-company row references.

## ER diagram (3NF)

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    CATEGORIES ||--o{ PRODUCTS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : sold_as
    ORDERS ||--o{ ORDER_ITEMS : includes

    CUSTOMERS {
        text org_id PK
        bigint customer_id PK
        text name
        text email
        text city
    }
    CATEGORIES {
        text org_id PK
        bigint category_id PK
        text name
    }
    PRODUCTS {
        text org_id PK
        bigint product_id PK
        bigint category_id FK
        text name
        numeric catalog_price
    }
    ORDERS {
        text org_id PK
        bigint order_id PK
        bigint customer_id FK
        date order_date
    }
    ORDER_ITEMS {
        text org_id PK
        bigint order_id PK,FK
        bigint product_id PK,FK
        numeric unit_price
        integer quantity
    }
```

## Tools (read-only, fixed SQL)
- `describe_schema` - shows public sales tables/columns/keys so the model can explain the design.
- `answer_business_question` - accepts only a named question enum (10 fixed queries), runs parameterized SQL scoped to `org_id`.
- `compare_designs` - runs the same named question against `staging.flat_sales` and the normalized tables, then returns an anomaly note.

No tool accepts raw SQL from the model.

## Security checks
- Auth remains in D1; business data is in Neon.
- `org_id` comes from verified token/membership lookup in D1 on every `/mcp` request.
- Normalized queries use `WHERE org_id = $1` parameter.
- `compare_designs` uses staging (demo flat data) plus normalized company-scoped results; it does not take SQL input.
- DB errors are logged server-side; model gets a generic retry message.

## Test status
- `npm run typecheck` passes.
- `npm test` passes (17 tests): CIMD + auth/tenant isolation + sales tool wiring/question catalog.
- Sales tool tests mock DB calls to validate tenant scoping and tool contract (no local Postgres in this environment). Migrations were applied to the real Neon branch.

## Deploy / test status
- Deployed `learn-mcp-step-05` to `https://learn-mcp-step-05.abdxaka.workers.dev/mcp` (Worker secrets set; values not recorded here).
- Migrations applied to Neon `step-05` branch.
- Signed-in company data seeded with `npm run db:seed-company -- <org_id>` (8 customers, 4 categories, 9 products, 28 orders, 37 order items).
- Claude/ChatGPT screenshots saved by user as `claude.png` and `chatgpt.png` (extra copies: `claude1/2.png`, `chatgpt1/2.png`).

## Still needed
- Review/commit/tag `step-05-done` in GitHub Desktop (no AI commits).

## Reflection
- I learned that normalization is mainly about putting each fact in one place, and tenant keys must be part of real table keys so company data cannot mix.
- The hard part was keeping the MCP auth pattern the same while replacing KV notes with Neon queries; I fixed it by copying the Step 04 handler structure and scoping every business query by org_id.
- Next I will learn Step 06 (Hyperdrive, writes, and row-level security) so the same design can handle production traffic and safe writes.
