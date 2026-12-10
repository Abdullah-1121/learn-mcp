-- 2NF (Second Normal Form): every non-key column depends on the whole key.
--
-- After 1NF, one order line is identified by (order_id, product_name). But
-- customer_name/email/city depend only on the order (and really on the
-- customer), and category depends only on the product. Those are partial
-- dependencies: facts that depend on part of the key, not the whole row.
--
-- We split the data into orders and order line facts. We still keep product and
-- customer details denormalized here; 3NF will pull them out.

DROP TABLE IF EXISTS staging.orders_2nf;
DROP TABLE IF EXISTS staging.order_items_2nf;

CREATE TABLE staging.orders_2nf AS
SELECT DISTINCT
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city
FROM staging.flat_sales_1nf;

CREATE TABLE staging.order_items_2nf AS
SELECT
  order_id,
  product_name,
  category,
  unit_price,
  quantity
FROM staging.flat_sales_1nf;

-- Now each table has a clear key: orders by order_id, order items by
-- (order_id, product_name). Customer facts live once per order, not once per
-- line. But customer facts are still repeated across different orders by the
-- same person, and category is still repeated across products. That's 3NF work.
SELECT COUNT(*) AS orders_after_2nf FROM staging.orders_2nf;
SELECT COUNT(*) AS order_items_after_2nf FROM staging.order_items_2nf;
