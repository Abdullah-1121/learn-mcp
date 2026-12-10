import pg from "pg";

const { Client } = pg;

// Copies the demo company's sales data into another company (org_id).
// Usage: npm run db:seed-company -- <org_id>
// This lets a signed-in user see the sample data in their own company.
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
    const counts = {};

    const customers = await client.query(
      `INSERT INTO customers (org_id, customer_id, name, email, city)
       SELECT $1, customer_id, name, email, city FROM customers WHERE org_id = 'demo-company'
       ON CONFLICT DO NOTHING`,
      [orgId],
    );
    counts.customers = customers.rowCount;

    const categories = await client.query(
      `INSERT INTO categories (org_id, category_id, name)
       SELECT $1, category_id, name FROM categories WHERE org_id = 'demo-company'
       ON CONFLICT DO NOTHING`,
      [orgId],
    );
    counts.categories = categories.rowCount;

    const products = await client.query(
      `INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
       SELECT $1, product_id, category_id, name, catalog_price FROM products WHERE org_id = 'demo-company'
       ON CONFLICT DO NOTHING`,
      [orgId],
    );
    counts.products = products.rowCount;

    const orders = await client.query(
      `INSERT INTO orders (org_id, order_id, customer_id, order_date)
       SELECT $1, order_id, customer_id, order_date FROM orders WHERE org_id = 'demo-company'
       ON CONFLICT DO NOTHING`,
      [orgId],
    );
    counts.orders = orders.rowCount;

    const items = await client.query(
      `INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
       SELECT $1, order_id, product_id, unit_price, quantity FROM order_items WHERE org_id = 'demo-company'
       ON CONFLICT DO NOTHING`,
      [orgId],
    );
    counts.order_items = items.rowCount;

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
