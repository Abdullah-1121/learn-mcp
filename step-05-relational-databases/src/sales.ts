import { z } from "zod";
import { createDbClient, type DbEnv } from "./db.js";

// The only questions the model may ask. Each name maps to fixed, reviewed SQL.
// The model picks a question by name; it never supplies SQL.
export const questionNameSchema = z.enum([
  "monthly_revenue",
  "top_products",
  "best_customers",
  "orders_by_city",
  "category_revenue",
  "average_order_value",
  "recent_orders",
  "product_units_sold",
  "customer_order_totals",
  "repeat_customers",
]);

export type QuestionName = z.infer<typeof questionNameSchema>;

type QueryDef = {
  label: string;
  description: string;
  // Normalized query is always scoped to the signed-in company (org_id = $1).
  normalizedSql: string;
  // Flat query runs against staging.flat_sales (demo data). No org_id column.
  flatSql: string;
  // compare_designs uses this to explain what the flat design gets wrong.
  anomalyNote: string;
};

export const QUESTIONS: Record<QuestionName, QueryDef> = {
  monthly_revenue: {
    label: "Monthly revenue",
    description: "Total revenue per month.",
    normalizedSql: `
      SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM orders o
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY date_trunc('month', o.order_date)
      ORDER BY month`,
    flatSql: `
      SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
             SUM(quantity * unit_price)::numeric(12,2) AS revenue
      FROM staging.flat_sales
      GROUP BY date_trunc('month', order_date)
      ORDER BY month`,
    anomalyNote:
      "Revenue totals can look right, but the flat table repeats customer/product facts on every line and the duplicated Amina row makes customer counts unreliable.",
  },
  top_products: {
    label: "Top products",
    description: "Products ranked by total revenue.",
    normalizedSql: `
      SELECT p.name AS product_name,
             SUM(oi.quantity)::bigint AS units_sold,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM order_items oi
      JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
      GROUP BY p.name
      ORDER BY revenue DESC, product_name`,
    flatSql: `
      SELECT product_name,
             SUM(quantity)::bigint AS units_sold,
             SUM(quantity * unit_price)::numeric(12,2) AS revenue
      FROM staging.flat_sales
      GROUP BY product_name
      ORDER BY revenue DESC, product_name`,
    anomalyNote:
      "The flat table can split the same product across inconsistent prices/names and stores the category on every row (update anomaly risk).",
  },
  best_customers: {
    label: "Best customers",
    description: "Customers ranked by total spend.",
    normalizedSql: `
      SELECT c.name AS customer_name,
             c.email,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS total_spend
      FROM customers c
      JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE c.org_id = $1
      GROUP BY c.name, c.email
      ORDER BY total_spend DESC, customer_name`,
    flatSql: `
      SELECT customer_name,
             customer_email AS email,
             SUM(quantity * unit_price)::numeric(12,2) AS total_spend
      FROM staging.flat_sales
      GROUP BY customer_name, customer_email
      ORDER BY total_spend DESC, customer_name`,
    anomalyNote:
      "Customer identity is repeated on every line. If a name/email is typed differently, the same person becomes two customers.",
  },
  orders_by_city: {
    label: "Orders by city",
    description: "Order counts grouped by customer city.",
    normalizedSql: `
      SELECT c.city,
             COUNT(DISTINCT o.order_id)::bigint AS order_count
      FROM customers c
      JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
      WHERE c.org_id = $1
      GROUP BY c.city
      ORDER BY order_count DESC, c.city`,
    flatSql: `
      SELECT customer_city AS city,
             COUNT(DISTINCT order_id)::bigint AS order_count
      FROM staging.flat_sales
      GROUP BY customer_city
      ORDER BY order_count DESC, customer_city`,
    anomalyNote:
      "Update anomaly: Amina Khan appears as Lahore and Karachi in the flat table, so city totals depend on stale repeated rows. The normalized table stores one current city per customer.",
  },
  category_revenue: {
    label: "Category revenue",
    description: "Revenue grouped by product category.",
    normalizedSql: `
      SELECT cat.name AS category,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM order_items oi
      JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY cat.name
      ORDER BY revenue DESC, category`,
    flatSql: `
      SELECT category,
             SUM(quantity * unit_price)::numeric(12,2) AS revenue
      FROM staging.flat_sales
      GROUP BY category
      ORDER BY revenue DESC, category`,
    anomalyNote:
      "Category is stored on every order line (and missing for rows that crammed products together). In 3NF, category lives once per category row.",
  },
  average_order_value: {
    label: "Average order value",
    description: "Average total value per order.",
    normalizedSql: `
      SELECT ROUND(AVG(order_total), 2)::numeric(12,2) AS average_order_value
      FROM (
        SELECT o.order_id, SUM(oi.quantity * oi.unit_price) AS order_total
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE o.org_id = $1
        GROUP BY o.order_id
      ) totals`,
    flatSql: `
      SELECT ROUND(AVG(order_total), 2)::numeric(12,2) AS average_order_value
      FROM (
        SELECT order_id, SUM(quantity * unit_price) AS order_total
        FROM staging.flat_sales
        GROUP BY order_id
      ) totals`,
    anomalyNote:
      "The flat table can over/under-count when a row contains multiple products in one cell (1NF violation) or bad repeated values.",
  },
  recent_orders: {
    label: "Recent orders",
    description: "Most recent orders with customer and total.",
    normalizedSql: `
      SELECT o.order_id,
             to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
             c.name AS customer_name,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS order_total
      FROM orders o
      JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY o.order_id, o.order_date, c.name
      ORDER BY o.order_date DESC, o.order_id DESC
      LIMIT 10`,
    flatSql: `
      SELECT order_id,
             to_char(order_date, 'YYYY-MM-DD') AS order_date,
             MAX(customer_name) AS customer_name,
             SUM(quantity * unit_price)::numeric(12,2) AS order_total
      FROM staging.flat_sales
      GROUP BY order_id, order_date
      ORDER BY order_date DESC, order_id DESC
      LIMIT 10`,
    anomalyNote:
      "Flat rows repeat the customer name on every line; the normalized design reads customer facts from one customers row through a foreign key.",
  },
  product_units_sold: {
    label: "Product units sold",
    description: "Total units sold for each product.",
    normalizedSql: `
      SELECT p.name AS product_name,
             SUM(oi.quantity)::bigint AS units_sold
      FROM order_items oi
      JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
      GROUP BY p.name
      ORDER BY units_sold DESC, product_name`,
    flatSql: `
      SELECT product_name,
             SUM(quantity)::bigint AS units_sold
      FROM staging.flat_sales
      GROUP BY product_name
      ORDER BY units_sold DESC, product_name`,
    anomalyNote:
      "In the flat table, the two 1NF-broken rows hid products inside one cell; after normalization each sold product is its own order_items row.",
  },
  customer_order_totals: {
    label: "Customer order totals",
    description: "Total spent and number of orders per customer.",
    normalizedSql: `
      SELECT c.name AS customer_name,
             COUNT(DISTINCT o.order_id)::bigint AS order_count,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS total_spend
      FROM customers c
      JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE c.org_id = $1
      GROUP BY c.name
      ORDER BY total_spend DESC, customer_name`,
    flatSql: `
      SELECT customer_name,
             COUNT(DISTINCT order_id)::bigint AS order_count,
             SUM(quantity * unit_price)::numeric(12,2) AS total_spend
      FROM staging.flat_sales
      GROUP BY customer_name
      ORDER BY total_spend DESC, customer_name`,
    anomalyNote:
      "Deleting a customer's only flat rows would lose the customer entirely (delete anomaly). The normalized schema keeps customers as their own rows.",
  },
  repeat_customers: {
    label: "Repeat customers",
    description: "Customers who placed more than one order.",
    normalizedSql: `
      SELECT c.name AS customer_name,
             c.email,
             COUNT(DISTINCT o.order_id)::bigint AS order_count
      FROM customers c
      JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
      WHERE c.org_id = $1
      GROUP BY c.name, c.email
      HAVING COUNT(DISTINCT o.order_id) > 1
      ORDER BY order_count DESC, customer_name`,
    flatSql: `
      SELECT customer_name,
             customer_email AS email,
             COUNT(DISTINCT order_id)::bigint AS order_count
      FROM staging.flat_sales
      GROUP BY customer_name, customer_email
      HAVING COUNT(DISTINCT order_id) > 1
      ORDER BY order_count DESC, customer_name`,
    anomalyNote:
      "Both can answer this, but the flat table makes customer identity fragile because the same person is duplicated across many rows.",
  },
};

export async function runQuery<T extends Record<string, unknown>>(
  env: DbEnv,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = createDbClient(env);
  await client.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows as T[];
  } finally {
    await client.end().catch(() => {});
  }
}

export async function describeSchema(env: DbEnv) {
  const sql = `
    SELECT
      c.table_name,
      c.column_name,
      c.data_type,
      c.is_nullable,
      c.ordinal_position,
      tc.constraint_type,
      tc.constraint_name
    FROM information_schema.columns c
    LEFT JOIN information_schema.key_column_usage kcu
      ON kcu.table_schema = c.table_schema
     AND kcu.table_name = c.table_name
     AND kcu.column_name = c.column_name
    LEFT JOIN information_schema.table_constraints tc
      ON tc.constraint_schema = kcu.constraint_schema
     AND tc.constraint_name = kcu.constraint_name
     AND tc.table_name = kcu.table_name
    WHERE c.table_schema = 'public'
      AND c.table_name IN ('customers', 'categories', 'products', 'orders', 'order_items')
    ORDER BY c.table_name, c.ordinal_position, tc.constraint_type NULLS LAST`;
  return runQuery(env, sql);
}

export async function listTableNames(env: DbEnv) {
  return runQuery<{ table_name: string }>(
    env,
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  );
}
