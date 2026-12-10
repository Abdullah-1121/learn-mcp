-- The messy starting point: one row per order line, like a spreadsheet export.
-- The same customer and product facts are repeated on many rows, and a few rows
-- cram several products into one cell. Step 5 normalizes this into 3NF.

CREATE SCHEMA IF NOT EXISTS staging;

DROP TABLE IF EXISTS staging.flat_sales;

CREATE TABLE staging.flat_sales (
  order_id integer NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  quantity integer NOT NULL
);

INSERT INTO staging.flat_sales
  (order_id, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
VALUES
  -- January
  (1001, '2025-01-05', 'Amina Khan',    'amina@example.com',  'Lahore',    'Basmati Rice 5kg',      'Grocery',      1800.00, 2),
  (1001, '2025-01-05', 'Amina Khan',    'amina@example.com',  'Lahore',    'Cooking Oil 5L',        'Grocery',      3200.00, 1),
  (1002, '2025-01-12', 'Bilal Ahmed',   'bilal@example.com',  'Karachi',   'Electric Kettle',       'Electronics',  6500.00, 1),
  (1003, '2025-01-18', 'Sara Malik',    'sara@example.com',   'Islamabad', 'Notebook A4',           'Stationery',    450.00, 10),
  (1003, '2025-01-18', 'Sara Malik',    'sara@example.com',   'Islamabad', 'Ball Pen Pack',         'Stationery',    300.00, 5),

  -- February (Amina moved city: update anomaly waiting to happen)
  (1004, '2025-02-03', 'Amina Khan',    'amina@example.com',  'Karachi',   'Green Tea 100 bags',    'Grocery',      1200.00, 3),
  (1005, '2025-02-14', 'Usman Raza',    'usman@example.com',  'Lahore',    'Desk Lamp',             'Electronics',  4200.00, 1),
  (1005, '2025-02-14', 'Usman Raza',    'usman@example.com',  'Lahore',    'USB-C Cable',           'Electronics',   900.00, 2),

  -- March (repeating-group / 1NF problem: several products in one cell)
  (1006, '2025-03-02', 'Hira Saeed',    'hira@example.com',   'Karachi',   'Basmati Rice 5kg, Cooking Oil 5L', 'Grocery', 1800.00, 1),
  (1007, '2025-03-09', 'Bilal Ahmed',   'bilal@example.com',  'Karachi',   'Notebook A4',           'Stationery',    450.00, 20),
  (1008, '2025-03-21', 'Fatima Noor',   'fatima@example.com', 'Multan',    'Water Bottle 1L',       'Home',          850.00, 4),

  -- April
  (1009, '2025-04-04', 'Sara Malik',    'sara@example.com',   'Islamabad', 'Desk Lamp',             'Electronics',  4200.00, 2),
  (1010, '2025-04-15', 'Usman Raza',    'usman@example.com',  'Lahore',    'Basmati Rice 5kg',      'Grocery',      1850.00, 2),
  (1010, '2025-04-15', 'Usman Raza',    'usman@example.com',  'Lahore',    'Green Tea 100 bags',    'Grocery',      1250.00, 1),

  -- May
  (1011, '2025-05-01', 'Amina Khan',    'amina@example.com',  'Karachi',   'Electric Kettle',       'Electronics',  6700.00, 1),
  (1012, '2025-05-19', 'Hassan Ali',    'hassan@example.com',  'Peshawar',  'Ball Pen Pack',         'Stationery',    320.00, 10),
  (1012, '2025-05-19', 'Hassan Ali',    'hassan@example.com',  'Peshawar',  'Notebook A4',           'Stationery',    470.00, 6),

  -- June
  (1013, '2025-06-06', 'Fatima Noor',   'fatima@example.com', 'Multan',    'Cooking Oil 5L',        'Grocery',      3300.00, 2),
  (1014, '2025-06-22', 'Bilal Ahmed',   'bilal@example.com',  'Karachi',   'USB-C Cable',           'Electronics',   950.00, 3),

  -- July
  (1015, '2025-07-03', 'Zainab Omar',   'zainab@example.com', 'Lahore',    'Water Bottle 1L',       'Home',          900.00, 2),
  (1015, '2025-07-03', 'Zainab Omar',   'zainab@example.com', 'Lahore',    'Desk Lamp',             'Electronics',  4300.00, 1),
  (1016, '2025-07-18', 'Sara Malik',    'sara@example.com',   'Islamabad', 'Basmati Rice 5kg',      'Grocery',      1850.00, 1),

  -- August
  (1017, '2025-08-11', 'Usman Raza',    'usman@example.com',  'Lahore',    'Electric Kettle',       'Electronics',  6800.00, 1),
  (1018, '2025-08-25', 'Hira Saeed',    'hira@example.com',   'Karachi',   'Notebook A4, Ball Pen Pack', 'Stationery', 450.00, 5),

  -- September
  (1019, '2025-09-07', 'Hassan Ali',    'hassan@example.com',  'Peshawar',  'Green Tea 100 bags',    'Grocery',      1300.00, 2),
  (1020, '2025-09-14', 'Amina Khan',    'amina@example.com',  'Karachi',   'Water Bottle 1L',       'Home',          900.00, 3),
  (1021, '2025-09-29', 'Fatima Noor',   'fatima@example.com', 'Multan',    'Desk Lamp',             'Electronics',  4400.00, 1),

  -- October
  (1022, '2025-10-05', 'Zainab Omar',   'zainab@example.com', 'Lahore',    'Basmati Rice 5kg',      'Grocery',      1900.00, 4),
  (1023, '2025-10-16', 'Bilal Ahmed',   'bilal@example.com',  'Karachi',   'Cooking Oil 5L',        'Grocery',      3400.00, 2),
  (1023, '2025-10-16', 'Bilal Ahmed',   'bilal@example.com',  'Karachi',   'Green Tea 100 bags',    'Grocery',      1300.00, 2),

  -- November
  (1024, '2025-11-08', 'Sara Malik',    'sara@example.com',   'Islamabad', 'USB-C Cable',           'Electronics',   950.00, 2),
  (1025, '2025-11-20', 'Usman Raza',    'usman@example.com',  'Lahore',    'Water Bottle 1L',       'Home',          900.00, 5),

  -- December
  (1026, '2025-12-01', 'Hassan Ali',    'hassan@example.com',  'Peshawar',  'Electric Kettle',       'Electronics',  7000.00, 1),
  (1027, '2025-12-12', 'Amina Khan',    'amina@example.com',  'Karachi',   'Notebook A4',           'Stationery',    500.00, 12),
  (1028, '2025-12-24', 'Zainab Omar',   'zainab@example.com', 'Lahore',    'Ball Pen Pack',         'Stationery',    350.00, 6);
