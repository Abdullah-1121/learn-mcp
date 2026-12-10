-- 1NF (First Normal Form): each cell holds one value, and there are no
-- repeating groups like "product1, product2" in one cell.
--
-- The flat table breaks 1NF in rows 1006 and 1018, where product_name holds two
-- products. We fix it by giving each product its own row.

DROP TABLE IF EXISTS staging.flat_sales_1nf;

CREATE TABLE staging.flat_sales_1nf AS
SELECT order_id, order_date, customer_name, customer_email, customer_city,
       'Basmati Rice 5kg'::text AS product_name, category, 1800.00::numeric(10,2) AS unit_price, 1 AS quantity
FROM staging.flat_sales
WHERE order_id = 1006 AND product_name LIKE 'Basmati Rice 5kg,%'

UNION ALL

SELECT order_id, order_date, customer_name, customer_email, customer_city,
       'Cooking Oil 5L'::text, category, 3200.00::numeric(10,2), 1
FROM staging.flat_sales
WHERE order_id = 1006 AND product_name LIKE 'Basmati Rice 5kg,%'

UNION ALL

SELECT order_id, order_date, customer_name, customer_email, customer_city,
       'Notebook A4'::text, category, 450.00::numeric(10,2), 5
FROM staging.flat_sales
WHERE order_id = 1018 AND product_name LIKE 'Notebook A4,%'

UNION ALL

SELECT order_id, order_date, customer_name, customer_email, customer_city,
       'Ball Pen Pack'::text, category, 300.00::numeric(10,2), 5
FROM staging.flat_sales
WHERE order_id = 1018 AND product_name LIKE 'Notebook A4,%'

UNION ALL

SELECT order_id, order_date, customer_name, customer_email, customer_city,
       product_name, category, unit_price, quantity
FROM staging.flat_sales
WHERE product_name NOT LIKE '%,%';

-- The result: one value per cell. We can now point at a single product_name.
SELECT COUNT(*) AS rows_after_1nf FROM staging.flat_sales_1nf;
