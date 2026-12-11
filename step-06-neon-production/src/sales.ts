import { z } from "zod";
import type pg from "pg";
import { forTenant, type DbEnv, type Tenant } from "./db.js";

// ---------- input schemas ----------

export const listOrdersInputSchema = z.object({
  dateFrom: z.string().date().optional().describe("Start date (YYYY-MM-DD), inclusive."),
  dateTo: z.string().date().optional().describe("End date (YYYY-MM-DD), inclusive."),
  customerId: z.number().int().positive().optional().describe("Filter to one customer id."),
  productId: z.number().int().positive().optional().describe("Filter to orders containing this product id."),
  limit: z.number().int().min(1).max(50).default(10).describe("Max rows to return (1-50)."),
  cursor: z.string().optional().describe("Opaque pagination cursor from a previous list_orders result."),
});

export type ListOrdersInput = z.infer<typeof listOrdersInputSchema>;

export const salesSummaryInputSchema = z.object({
  groupBy: z.enum(["month", "product", "customer"]).describe("How to group totals."),
  dateFrom: z.string().date().optional().describe("Start date (YYYY-MM-DD), inclusive."),
  dateTo: z.string().date().optional().describe("End date (YYYY-MM-DD), inclusive."),
  limit: z.number().int().min(1).max(50).default(12).describe("Max rows to return (1-50)."),
});

export type SalesSummaryInput = z.infer<typeof salesSummaryInputSchema>;

export const createOrderInputSchema = z.object({
  customerId: z.number().int().positive().describe("Existing customer id."),
  orderDate: z.string().date().describe("Order date (YYYY-MM-DD)."),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive().describe("Product id."),
        quantity: z.number().int().min(1).max(10_000).describe("Quantity (whole units)."),
      }),
    )
    .min(1)
    .max(50)
    .describe("Order lines (1-50)."),
});

export type CreateOrderInput = z.infer<typeof createOrderInputSchema>;

// compare_designs keeps the step-5 teaching value: flat vs normalized.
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

type CompareDef = {
  label: string;
  normalizedSql: string;
  flatSql: string;
  anomalyNote: string;
};

export const COMPARE_QUESTIONS: Record<QuestionName, CompareDef> = {
  monthly_revenue: {
    label: "Monthly revenue",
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
      "Update anomaly: Amina Khan appears as Lahore and Karachi in the flat table, so city totals depend on stale repeated rows.",
  },
  category_revenue: {
    label: "Category revenue",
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
      "Category is stored on every order line in the flat table. In 3NF, category lives once per category row.",
  },
  average_order_value: {
    label: "Average order value",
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
      "The flat table can over/under-count when a row contains multiple products in one cell (1NF violation).",
  },
  recent_orders: {
    label: "Recent orders",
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
      "Flat rows repeat the customer name on every line; the normalized design reads customer facts from one customers row.",
  },
  product_units_sold: {
    label: "Product units sold",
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
      "In the flat table, 1NF-broken rows hid products inside one cell; after normalization each sold product is its own row.",
  },
  customer_order_totals: {
    label: "Customer order totals",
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

// ---------- helpers ----------

function encodeCursor(value: { order_date: string; order_id: number }): string {
  return btoa(JSON.stringify(value));
}

function decodeCursor(cursor: string): { order_date: string; order_id: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(atob(cursor));
  } catch {
    throw new Error("Invalid cursor.");
  }
  const schema = z.object({ order_date: z.string().date(), order_id: z.number().int().positive() });
  const result = schema.safeParse(parsed);
  if (!result.success) throw new Error("Invalid cursor.");
  return result.data;
}

async function query<T extends Record<string, unknown>>(client: pg.Client, sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await client.query(sql, params);
  return result.rows as T[];
}

// ---------- tool implementations ----------

export async function describeSchema(env: DbEnv, tenant: Tenant) {
  return forTenant(env, tenant, async (client) => {
    const columns = await query(client, `
      SELECT c.table_name, c.column_name, c.data_type, c.is_nullable, c.ordinal_position,
             tc.constraint_type, tc.constraint_name
      FROM information_schema.columns c
      LEFT JOIN information_schema.key_column_usage kcu
        ON kcu.table_schema = c.table_schema AND kcu.table_name = c.table_name AND kcu.column_name = c.column_name
      LEFT JOIN information_schema.table_constraints tc
        ON tc.constraint_schema = kcu.constraint_schema AND tc.constraint_name = kcu.constraint_name AND tc.table_name = kcu.table_name
      WHERE c.table_schema = 'public'
        AND c.table_name IN ('customers', 'categories', 'products', 'orders', 'order_items')
      ORDER BY c.table_name, c.ordinal_position, tc.constraint_type NULLS LAST`);
    return columns;
  });
}

export async function listOrders(env: DbEnv, tenant: Tenant, input: ListOrdersInput) {
  return forTenant(env, tenant, async (client) => {
    const params: unknown[] = [tenant.orgId];
    const where: string[] = ["o.org_id = $1"];

    if (input.dateFrom) { params.push(input.dateFrom); where.push(`o.order_date >= $${params.length}::date`); }
    if (input.dateTo) { params.push(input.dateTo); where.push(`o.order_date <= $${params.length}::date`); }
    if (input.customerId) { params.push(input.customerId); where.push(`o.customer_id = $${params.length}`); }
    if (input.productId) {
      params.push(input.productId);
      where.push(`EXISTS (SELECT 1 FROM order_items oi2 WHERE oi2.org_id = o.org_id AND oi2.order_id = o.order_id AND oi2.product_id = $${params.length})`);
    }
    if (input.cursor) {
      const c = decodeCursor(input.cursor);
      params.push(c.order_date, c.order_id);
      where.push(`(o.order_date, o.order_id) < ($${params.length - 1}::date, $${params.length}::bigint)`);
    }

    const limit = input.limit;
    params.push(limit + 1); // fetch one extra to detect next page
    const limitParam = `$${params.length}`;

    const rows = await query<Record<string, unknown>>(client, `
      SELECT o.order_id,
             to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
             o.customer_id,
             c.name AS customer_name,
             COUNT(oi.product_id)::int AS line_count,
             SUM(oi.quantity)::bigint AS units,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS order_total
      FROM orders o
      JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE ${where.join(" AND ")}
      GROUP BY o.order_id, o.order_date, o.customer_id, c.name
      ORDER BY o.order_date DESC, o.order_id DESC
      LIMIT ${limitParam}`, params);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1] as { order_date?: string; order_id?: number } | undefined;
    const nextCursor = hasMore && last?.order_date && last?.order_id
      ? encodeCursor({ order_date: last.order_date, order_id: Number(last.order_id) })
      : null;

    // A small summary so the model doesn't have to infer it.
    const totals = page.reduce<{ totalUnits: number; totalRevenue: number }>(
      (acc, r) => {
        acc.totalUnits += Number(r.units ?? 0);
        acc.totalRevenue += Number(r.order_total ?? 0);
        return acc;
      },
      { totalUnits: 0, totalRevenue: 0 },
    );

    return {
      orders: page,
      page: { limit, returned: page.length, hasMore, nextCursor },
      summary: { returnedRevenue: totals.totalRevenue.toFixed(2), returnedUnits: totals.totalUnits },
      scope: { orgId: tenant.orgId },
    };
  });
}

export async function getSalesSummary(env: DbEnv, tenant: Tenant, input: SalesSummaryInput) {
  return forTenant(env, tenant, async (client) => {
    const params: unknown[] = [tenant.orgId];
    const where: string[] = ["o.org_id = $1"];
    if (input.dateFrom) { params.push(input.dateFrom); where.push(`o.order_date >= $${params.length}::date`); }
    if (input.dateTo) { params.push(input.dateTo); where.push(`o.order_date <= $${params.length}::date`); }
    params.push(input.limit);
    const limitParam = `$${params.length}`;
    const whereSql = where.join(" AND ");

    let sql: string;
    if (input.groupBy === "month") {
      sql = `
        SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
               COUNT(DISTINCT o.order_id)::bigint AS order_count,
               SUM(oi.quantity)::bigint AS units_sold,
               SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE ${whereSql}
        GROUP BY date_trunc('month', o.order_date)
        ORDER BY month DESC
        LIMIT ${limitParam}`;
    } else if (input.groupBy === "product") {
      sql = `
        SELECT p.product_id, p.name AS product_name,
               SUM(oi.quantity)::bigint AS units_sold,
               SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        WHERE ${whereSql}
        GROUP BY p.product_id, p.name
        ORDER BY revenue DESC, product_name
        LIMIT ${limitParam}`;
    } else {
      sql = `
        SELECT c.customer_id, c.name AS customer_name,
               COUNT(DISTINCT o.order_id)::bigint AS order_count,
               SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS total_spend
        FROM orders o
        JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE ${whereSql}
        GROUP BY c.customer_id, c.name
        ORDER BY total_spend DESC, customer_name
        LIMIT ${limitParam}`;
    }

    const rows = await query(client, sql, params);
    return { groupBy: input.groupBy, rows, scope: { orgId: tenant.orgId } };
  });
}

export class NotFoundError extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export async function createOrder(env: DbEnv, tenant: Tenant, input: CreateOrderInput) {
  return forTenant(env, tenant, async (client) => {
    // Verify customer exists in this tenant. RLS also hides other tenants, but
    // we return the same "not found" message either way.
    const customer = await query<{ customer_id: number }>(client,
      `SELECT customer_id FROM customers WHERE org_id = $1 AND customer_id = $2`, [tenant.orgId, input.customerId]);
    if (customer.length === 0) {
      throw new NotFoundError("Customer not found.");
    }

    // Resolve products and copy the current catalog price as the sale-time unit_price.
    const productIds = input.items.map((i) => i.productId);
    const uniqueIds = [...new Set(productIds)];
    if (uniqueIds.length !== productIds.length) {
      throw new ValidationError("Each product can appear only once per order. Combine quantities into one line.");
    }

    const products = await query<{ product_id: number; catalog_price: string; name: string }>(client,
      `SELECT product_id, catalog_price, name FROM products WHERE org_id = $1 AND product_id = ANY($2::bigint[])`,
      [tenant.orgId, uniqueIds]);
    if (products.length !== uniqueIds.length) {
      // Deliberately identical to "missing" - never reveal whether it belongs to another company.
      throw new NotFoundError("One or more products were not found.");
    }
    const priceById = new Map(products.map((p) => [Number(p.product_id), { price: p.catalog_price, name: p.name }]));

    // Serialize order-number assignment per org within this transaction.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [tenant.orgId]);

    // Create order (next id scoped to org).
    const orderRow = await query<{ order_id: number }>(client, `
      INSERT INTO orders (org_id, order_id, customer_id, order_date)
      VALUES ($1, (SELECT COALESCE(MAX(order_id), 0) + 1 FROM orders WHERE org_id = $1), $2, $3::date)
      RETURNING order_id`, [tenant.orgId, input.customerId, input.orderDate]);
    const orderId = Number(orderRow[0].order_id);

    let total = 0;
    const lines: Array<Record<string, unknown>> = [];
    for (const item of input.items) {
      const product = priceById.get(item.productId)!;
      await client.query(
        `INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        [tenant.orgId, orderId, item.productId, product.price, item.quantity],
      );
      const lineTotal = Number(product.price) * item.quantity;
      total += lineTotal;
      lines.push({ productId: item.productId, name: product.name, quantity: item.quantity, unitPrice: product.price, lineTotal: lineTotal.toFixed(2) });
    }

    return {
      order: { orderId, customerId: input.customerId, orderDate: input.orderDate, lineCount: lines.length, total: total.toFixed(2) },
      lines,
      scope: { orgId: tenant.orgId },
    };
  });
}

export async function compareDesigns(env: DbEnv, tenant: Tenant, question: QuestionName) {
  const def = COMPARE_QUESTIONS[question];
  return forTenant(env, tenant, async (client) => {
    // Flat is the shared demo staging table (no org_id). Normalized is scoped by tenant/RLS.
    // Run sequentially: a single pg Client cannot run concurrent queries.
    const flatRows = await query(client, def.flatSql);
    const normalizedRows = await query(client, def.normalizedSql, [tenant.orgId]);
    return {
      question,
      label: def.label,
      orgId: tenant.orgId,
      flat: { table: "staging.flat_sales", rows: flatRows },
      normalized: { tables: ["customers", "categories", "products", "orders", "order_items"], rows: normalizedRows },
      anomaly_note: def.anomalyNote,
    };
  });
}
