Live MCP endpoint: https://learn-mcp-step-05.osqazi.workers.dev/mcp

# Step 05: Normalizing Stockroom sales

## The import

`staging.flat_sales` starts with 72 order-line rows covering January through December 2025: 24 orders, eight customers, and nine products. The demo rows belong to `org_demo`. Every line repeats the customer's name, email and city, and the product's name, category and sale price.

Most rows have one product per line. Three orders also repeat a semicolon-separated `order_products` list in one cell. The line's `product_name` is still one product; `order_products` is deliberately non-atomic so the first migration gives us a concrete 1NF example.

These rollback-safe queries make the flat table's anomalies visible. Run them after migration 0001; each transaction rolls back its demonstration change.

### Update anomaly

Ali's city is repeated on every order line. Updating just one line leaves two versions of the same customer fact:

```sql
BEGIN;
UPDATE staging.flat_sales
SET customer_city = 'Hyderabad'
WHERE order_id = 'SO-2025-01-002' AND line_no = 1
RETURNING customer_id, order_id, line_no, customer_city;

SELECT order_id, line_no, customer_city
FROM staging.flat_sales
WHERE customer_id = 'cust-ali'
ORDER BY order_id, line_no;
ROLLBACK;
```

### Insert anomaly

The flat table cannot represent a product that has not been sold yet: inserting its catalog facts without inventing an order and customer fails a required column. This block catches and displays the expected constraint error without leaving a failed transaction open:

```sql
BEGIN;
DO $$
BEGIN
  INSERT INTO staging.flat_sales
    (org_id, product_id, product_name, category_id, category_name, unit_price)
  VALUES
    ('org_demo', 'prod-new', 'New Product', 'cat-pantry', 'Pantry', 9.99);
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'Insert anomaly: a product-only row is rejected: %', SQLERRM;
END $$;
ROLLBACK;
```

### Delete anomaly

The Seasonal Gift Hamper appears on one order line. Deleting that line removes the only stored copy of the product and category facts:

```sql
BEGIN;
DELETE FROM staging.flat_sales
WHERE order_id = 'SO-2025-12-002' AND line_no = 3
RETURNING product_id, product_name, category_name;

SELECT count(*) AS remaining_hamper_rows
FROM staging.flat_sales
WHERE product_id = 'prod-hamper';
ROLLBACK;
```

## 1NF — one value per cell

**Rule:** each cell contains one value, with no list or repeating group.

**What breaks it:** `flat_sales.order_products` contains several product names in one cell. The other imported attributes are scalar values; the customer and product facts repeat across rows, but repetition is not itself a 1NF violation.

**Migration 0002:** `0002_first_normal_form.sql` expands each populated product list into `staging.order_product_list_items`, one product name per row, and copies the actual order lines into `staging.sales_1nf` without the redundant list column. Customer and product descriptions still repeat in `sales_1nf`; we have only made the values atomic.

## 2NF — depend on the whole key

**Rule:** every non-key fact depends on the entire primary key, not just part of a composite key.

Treat a flat order line as identified by `(org_id, order_id, line_no)`. The order date and customer facts are determined by `(org_id, order_id)`, while product name and category facts are determined by `(org_id, product_id)`. Those facts do not depend on the whole line key.

**Migration 0003:** `0003_second_normal_form.sql` separates those dependencies into:

- `staging.orders_2nf`, keyed by `(org_id, order_id)`, for the order and its customer details.
- `staging.products_2nf`, keyed by `(org_id, product_id)`, for product details.
- `staging.order_items_2nf`, keyed by `(org_id, order_id, line_no)`, for each line's product, quantity and sale price.

This is 2NF, but not yet 3NF. In `orders_2nf`, customer name, email and city depend on `customer_id`. In `products_2nf`, `category_name` depends on `category_id`.

## 3NF — depend on nothing but the key

**Rule:** a non-key fact depends on the key, the whole key, and nothing but the key. Remove facts that depend on another non-key column.

**Migration 0004:** `0004_third_normal_form.sql` creates the final `customers`, `categories`, `products`, `orders` and `order_items` tables, then moves the rows from the 2NF tables:

- Customer name, email and city live once in `customers`.
- Category name lives once in `categories`; `products` points to its category.
- `orders` points to its customer; `order_items` points to its order and product.
- The company ID is part of every primary key and every foreign key. A line for one company cannot point to another company's order or product.
- `NOT NULL`, `CHECK` and company-scoped `UNIQUE` constraints reject incomplete, invalid or duplicate facts.

`order_items.unit_price` remains a copy on purpose. It records what the customer paid on that particular line, including any sale discount. `products.current_price` can change later; changing it must not rewrite an old order or its revenue.

The sample rows are loaded under `org_demo`. After signing in, copy them to the company shown by `whoami`: set `SEED_ORG_ID` in the ignored `.dev.vars`, then run `npm run db:seed`. The script copies the demo's categories, customers, products, orders and order lines under that `org_id`; it leaves existing rows alone.

## Final relationships

```mermaid
erDiagram
    CUSTOMERS {
        text org_id PK
        text customer_id PK
        text name
        text email
        text city
    }
    CATEGORIES {
        text org_id PK
        text category_id PK
        text name
    }
    PRODUCTS {
        text org_id PK
        text product_id PK
        text category_id FK
        text name
        numeric current_price
    }
    ORDERS {
        text org_id PK
        text order_id PK
        text customer_id FK
        date order_date
    }
    ORDER_ITEMS {
        text org_id PK
        text order_id PK, FK
        int line_no PK
        text product_id FK
        int quantity
        numeric unit_price
    }

    CUSTOMERS ||--o{ ORDERS : "org_id + customer_id"
    CATEGORIES ||--o{ PRODUCTS : "org_id + category_id"
    ORDERS ||--|{ ORDER_ITEMS : "org_id + order_id"
    PRODUCTS ||--o{ ORDER_ITEMS : "org_id + product_id"
```

For example, an order item referencing `(org_id = 'org_demo', order_id = 'SO-2025-01-001')` must find that exact company/order pair in `orders`. Matching only the order ID is not enough.

## Retired after grading (2026-12-21)

The step-05 auth D1 database (`learn-mcp-step-05-auth`) was exported to `C:/Users/DELL/AppData/Local/Temp/step-05-auth.sql` and then deleted, to free a D1 slot for step 18 on the free plan. Its `/mcp` URL no longer works after its Worker is retired. The tag and code stay in the fork.

## Reflection

I learned how normalization separates customer, category, product, order and order-item facts, while composite keys keep each relationship inside its company; I also learned why an order item keeps its historical `unit_price`.
The hardest part was getting useful answers after signing in, because the demo rows belonged to `org_demo` rather than my company; I used `whoami` to get my `orgId`, set `SEED_ORG_ID`, and ran the seed script, then confirmed the tools returned results.
Next, I will learn how Hyperdrive and row-level security make these tenant-scoped database queries production-ready in Step 06.
