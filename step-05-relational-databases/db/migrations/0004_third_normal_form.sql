-- 3NF rule: non-key facts depend on the key, the whole key, and nothing but
-- the key. Move customer and category descriptions out of their dependents.
CREATE TABLE customers (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  customer_id text NOT NULL CHECK (length(trim(customer_id)) > 0),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  email text NOT NULL CHECK (position('@' in email) > 1),
  city text NOT NULL CHECK (length(trim(city)) > 0),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE categories (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  category_id text NOT NULL CHECK (length(trim(category_id)) > 0),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE products (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  product_id text NOT NULL CHECK (length(trim(product_id)) > 0),
  category_id text NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  current_price numeric(10, 2) NOT NULL CHECK (current_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE orders (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  order_id text NOT NULL CHECK (length(trim(order_id)) > 0),
  customer_id text NOT NULL,
  order_date date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE order_items (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  -- This is the actual price charged on this order line, not a duplicate of
  -- today's catalog price. A later product price change must not rewrite history.
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

INSERT INTO customers (org_id, customer_id, name, email, city)
SELECT DISTINCT org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf;

INSERT INTO categories (org_id, category_id, name)
SELECT DISTINCT org_id, category_id, category_name
FROM staging.products_2nf;

INSERT INTO products (org_id, product_id, category_id, name, current_price)
SELECT org_id, product_id, category_id, product_name, current_price
FROM staging.products_2nf;

INSERT INTO orders (org_id, order_id, customer_id, order_date)
SELECT org_id, order_id, customer_id, order_date
FROM staging.orders_2nf;

INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
SELECT org_id, order_id, line_no, product_id, quantity, unit_price
FROM staging.order_items_2nf;
