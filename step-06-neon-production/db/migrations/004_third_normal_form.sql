-- 3NF (Third Normal Form): no non-key column depends on another non-key column.
-- Each fact lives in the table it describes.
--
-- After 2NF, customer details repeat across orders by the same person, and
-- category repeats across products. category depends on the product, not on the
-- order line key directly in a clean way - so we pull out customers, categories,
-- and products. The "copy on purpose": order_items keeps unit_price, because the
-- price paid at sale time must not change when the catalog price changes.
--
-- Every business table is tenant-scoped by org_id (the company from step 4).
-- The company is part of every key, and foreign keys include org_id so no row
-- can point at another company's row (the lesson 19.7 pattern).

CREATE TABLE IF NOT EXISTS customers (
  org_id text NOT NULL,
  customer_id bigint NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  city text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS categories (
  org_id text NOT NULL,
  category_id bigint NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS products (
  org_id text NOT NULL,
  product_id bigint NOT NULL,
  category_id bigint NOT NULL,
  name text NOT NULL,
  catalog_price numeric(10, 2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE IF NOT EXISTS orders (
  org_id text NOT NULL,
  order_id bigint NOT NULL,
  customer_id bigint NOT NULL,
  order_date date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE IF NOT EXISTS order_items (
  org_id text NOT NULL,
  order_id bigint NOT NULL,
  product_id bigint NOT NULL,
  -- Copy on purpose: the price paid at sale time. It must not change when the
  -- catalog price changes later, so it breaks 3NF deliberately.
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

-- Seed a demo company so the schema can be explored before a real company signs in.
-- The demo data comes from the normalized staging tables.
DO $$
DECLARE
  demo text := 'demo-company';
BEGIN
  -- Customers: one row per person. Amina's city becomes the latest value
  -- (Karachi) - the flat table's two-city anomaly is fixed by having one fact.
  INSERT INTO customers (org_id, customer_id, name, email, city)
  SELECT demo,
         row_number() OVER (ORDER BY MAX(order_date), customer_email),
         (array_agg(customer_name ORDER BY order_date DESC))[1],
         customer_email,
         (array_agg(customer_city ORDER BY order_date DESC))[1]
  FROM staging.orders_2nf
  GROUP BY customer_email
  ON CONFLICT DO NOTHING;

  -- Categories: one row per category.
  INSERT INTO categories (org_id, category_id, name)
  SELECT demo, row_number() OVER (ORDER BY category), category
  FROM (
    SELECT DISTINCT category FROM staging.order_items_2nf
  ) c
  ON CONFLICT DO NOTHING;

  -- Products: one row per product, linked to its category. Catalog price is the
  -- latest price seen; order_items will keep the price paid at sale time.
  INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
  SELECT demo,
         row_number() OVER (ORDER BY p.product_name),
         cat.category_id,
         p.product_name,
         p.catalog_price
  FROM (
    SELECT product_name,
           (array_agg(category ORDER BY order_id DESC))[1] AS category,
           (array_agg(unit_price ORDER BY order_id DESC))[1] AS catalog_price
    FROM staging.order_items_2nf
    GROUP BY product_name
  ) p
  JOIN categories cat ON cat.org_id = demo AND cat.name = p.category
  ON CONFLICT DO NOTHING;

  -- Orders: one row per order, linked to the customer.
  INSERT INTO orders (org_id, order_id, customer_id, order_date)
  SELECT demo, o.order_id, cu.customer_id, o.order_date
  FROM staging.orders_2nf o
  JOIN customers cu ON cu.org_id = demo AND cu.email = o.customer_email
  ON CONFLICT DO NOTHING;

  -- Order items: one row per product on an order. unit_price is the sale price
  -- (copied on purpose) and quantity is validated by a CHECK constraint.
  INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
  SELECT demo, oi.order_id, pr.product_id, oi.unit_price, oi.quantity
  FROM staging.order_items_2nf oi
  JOIN products pr ON pr.org_id = demo AND pr.name = oi.product_name
  ON CONFLICT DO NOTHING;
END $$;
