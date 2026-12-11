-- 2NF rule: every non-key fact must depend on the whole key.
-- In a flat order line, customer/order facts depend on (org_id, order_id),
-- while product facts depend on (org_id, product_id), not on the whole
-- (org_id, order_id, line_no) key. Split those facts away from line facts.
CREATE TABLE staging.orders_2nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  order_date date NOT NULL,
  PRIMARY KEY (org_id, order_id)
);

INSERT INTO staging.orders_2nf (
  org_id, order_id, customer_id, customer_name, customer_email, customer_city, order_date
)
SELECT DISTINCT org_id, order_id, customer_id, customer_name,
       customer_email, customer_city, order_date
FROM staging.sales_1nf;

CREATE TABLE staging.products_2nf (
  org_id text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  category_id text NOT NULL,
  category_name text NOT NULL,
  current_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (org_id, product_id)
);

INSERT INTO staging.products_2nf (
  org_id, product_id, product_name, category_id, category_name, current_price
)
SELECT DISTINCT ON (org_id, product_id)
       org_id, product_id, product_name, category_id, category_name, unit_price
FROM staging.sales_1nf
ORDER BY org_id, product_id, order_date DESC, order_id DESC, line_no DESC;

CREATE TABLE staging.order_items_2nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL,
  product_id text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES staging.products_2nf (org_id, product_id)
);

INSERT INTO staging.order_items_2nf (
  org_id, order_id, line_no, product_id, quantity, unit_price
)
SELECT org_id, order_id, line_no, product_id, quantity, unit_price
FROM staging.sales_1nf;

-- These 2NF tables still have transitive dependencies: customer details depend
-- on customer_id in orders_2nf, and category_name depends on category_id in
-- products_2nf. The next migration removes those dependencies.
