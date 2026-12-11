import pg from "pg";

const { Client } = pg;

// Copies the demo company's sales data into another company (org_id).
// Usage: npm run db:seed-company -- <org_id>
// Runs as the OWNER role. With FORCE RLS enabled, we set app.tenant_id explicitly
// (same pattern as the Worker) so the script is clear about which company it touches.
const orgId = process.argv[2];
if (!orgId) {
  console.error("Usage: npm run db:seed-company -- <org_id>");
  process.exit(1);
}
if (orgId === "demo-company") {
  console.error("Refusing to copy demo-company onto itself.");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Missing DATABASE_URL. Put it in .dev.vars or your environment.");
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });
client.on("error", (error) => {
  console.error("Database connection error:", error.message);
});

async function main() {
  await client.connect();
  await client.query("BEGIN");
  try {
    // Read demo data (tenant = demo-company).
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-company"]);
    const customers = (await client.query(`SELECT customer_id, name, email, city FROM customers WHERE org_id = 'demo-company' ORDER BY customer_id`)).rows;
    const categories = (await client.query(`SELECT category_id, name FROM categories WHERE org_id = 'demo-company' ORDER BY category_id`)).rows;
    const products = (await client.query(`SELECT product_id, category_id, name, catalog_price FROM products WHERE org_id = 'demo-company' ORDER BY product_id`)).rows;
    const orders = (await client.query(`SELECT order_id, customer_id, order_date FROM orders WHERE org_id = 'demo-company' ORDER BY order_id`)).rows;
    const items = (await client.query(`SELECT order_id, product_id, unit_price, quantity FROM order_items WHERE org_id = 'demo-company' ORDER BY order_id, product_id`)).rows;

    // Write into the target company (tenant = target org).
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const counts = {};

    const c = await client.query(
      `INSERT INTO customers (org_id, customer_id, name, email, city)
       SELECT $1, x.customer_id, x.name, x.email, x.city
       FROM jsonb_to_recordset($2::jsonb) AS x(customer_id bigint, name text, email text, city text)
       ON CONFLICT DO NOTHING`,
      [orgId, JSON.stringify(customers)],
    );
    counts.customers = c.rowCount;

    const cat = await client.query(
      `INSERT INTO categories (org_id, category_id, name)
       SELECT $1, x.category_id, x.name
       FROM jsonb_to_recordset($2::jsonb) AS x(category_id bigint, name text)
       ON CONFLICT DO NOTHING`,
      [orgId, JSON.stringify(categories)],
    );
    counts.categories = cat.rowCount;

    const p = await client.query(
      `INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
       SELECT $1, x.product_id, x.category_id, x.name, x.catalog_price
       FROM jsonb_to_recordset($2::jsonb) AS x(product_id bigint, category_id bigint, name text, catalog_price numeric)
       ON CONFLICT DO NOTHING`,
      [orgId, JSON.stringify(products)],
    );
    counts.products = p.rowCount;

    const o = await client.query(
      `INSERT INTO orders (org_id, order_id, customer_id, order_date)
       SELECT $1, x.order_id, x.customer_id, x.order_date::date
       FROM jsonb_to_recordset($2::jsonb) AS x(order_id bigint, customer_id bigint, order_date text)
       ON CONFLICT DO NOTHING`,
      [orgId, JSON.stringify(orders)],
    );
    counts.orders = o.rowCount;

    const oi = await client.query(
      `INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
       SELECT $1, x.order_id, x.product_id, x.unit_price, x.quantity
       FROM jsonb_to_recordset($2::jsonb) AS x(order_id bigint, product_id bigint, unit_price numeric, quantity integer)
       ON CONFLICT DO NOTHING`,
      [orgId, JSON.stringify(items)],
    );
    counts.order_items = oi.rowCount;

    await client.query("COMMIT");
    console.log(`Seeded company ${orgId} from demo-company:`, counts);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

main()
  .catch((error) => {
    console.error("Seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => {});
  });
