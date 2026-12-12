-- 1NF rule: each cell contains one value, with no repeating group.
-- flat_sales.order_products contains semicolon-separated product names. The
-- actual order-line product is already one value in product_name; this new
-- table preserves the imported lists as one product name per row.
CREATE TABLE staging.order_product_list_items (
  org_id text NOT NULL,
  order_id text NOT NULL,
  list_position integer NOT NULL,
  product_name text NOT NULL,
  PRIMARY KEY (org_id, order_id, list_position)
);

INSERT INTO staging.order_product_list_items (org_id, order_id, list_position, product_name)
SELECT flat.org_id,
       flat.order_id,
       item.list_index::integer,
       trim(item.product_name)
FROM staging.flat_sales AS flat
CROSS JOIN LATERAL unnest(string_to_array(flat.order_products, '; '))
  WITH ORDINALITY AS item(product_name, list_index)
WHERE flat.order_products IS NOT NULL
  AND flat.line_no = 1;

-- This is now an atomic, one-row-per-order-line copy. The repeated customer
-- and product facts remain on purpose until later normal forms split them.
CREATE TABLE staging.sales_1nf AS
SELECT org_id, order_id, line_no, order_date,
       customer_id, customer_name, customer_email, customer_city,
       product_id, product_name, category_id, category_name,
       quantity, unit_price
FROM staging.flat_sales;
