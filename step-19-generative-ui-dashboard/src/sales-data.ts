import type { Client } from "pg";
import { withTenantTransaction } from "./database";
import { emitEvent } from "./events";

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "orders_by_month",
  "average_order_value_by_month",
  "revenue_by_category",
  "units_by_product",
  "customers_by_city",
  "repeat_customers",
  "largest_orders",
] as const;

export type BusinessQuestion = (typeof BUSINESS_QUESTIONS)[number];
export type SalesRow = Record<string, unknown>;
type QueryOptions = { limit: number };
type PairedQuery = { flat: string; normalized: string; key: string };

// Only these reviewed SQL statements can run. Model input selects a name from
// BUSINESS_QUESTIONS; it never supplies SQL or an identifier.
const salesQueries: Record<BusinessQuestion, PairedQuery> = {
  monthly_revenue: {
    key: "month",
    flat: `SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY date_trunc('month', order_date)
           ORDER BY month DESC LIMIT $2`,
    normalized: `SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM orders o JOIN order_items i USING (org_id, order_id)
                 WHERE o.org_id = $1
                 GROUP BY date_trunc('month', o.order_date)
                 ORDER BY month DESC LIMIT $2`,
  },
  top_products: {
    key: "product_id",
    flat: `SELECT product_id, product_name AS product, sum(quantity)::int AS quantity_sold,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY product_id, product_name
           ORDER BY sum(quantity * unit_price) DESC, product_id LIMIT $2`,
    normalized: `SELECT p.product_id, p.name AS product, sum(i.quantity)::int AS quantity_sold,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM order_items i JOIN products p USING (org_id, product_id)
                 WHERE i.org_id = $1 GROUP BY p.product_id, p.name
                 ORDER BY sum(i.quantity * i.unit_price) DESC, p.product_id LIMIT $2`,
  },
  best_customers: {
    key: "customer_id",
    flat: `SELECT customer_id, customer_name AS customer,
                  count(DISTINCT order_id)::int AS orders,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY customer_id, customer_name
           ORDER BY sum(quantity * unit_price) DESC, customer_id LIMIT $2`,
    normalized: `SELECT c.customer_id, c.name AS customer, count(DISTINCT o.order_id)::int AS orders,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM customers c JOIN orders o USING (org_id, customer_id)
                 JOIN order_items i USING (org_id, order_id)
                 WHERE c.org_id = $1 GROUP BY c.customer_id, c.name
                 ORDER BY sum(i.quantity * i.unit_price) DESC, c.customer_id LIMIT $2`,
  },
  orders_by_month: {
    key: "month",
    flat: `SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
                  count(DISTINCT order_id)::int AS orders
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY date_trunc('month', order_date)
           ORDER BY month DESC LIMIT $2`,
    normalized: `SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
                        count(*)::int AS orders
                 FROM orders WHERE org_id = $1
                 GROUP BY date_trunc('month', order_date)
                 ORDER BY month DESC LIMIT $2`,
  },
  average_order_value_by_month: {
    key: "month",
    flat: `SELECT month, round(avg(order_revenue), 2)::text AS average_order_value
           FROM (
             SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
                    order_id, sum(quantity * unit_price) AS order_revenue
             FROM staging.flat_sales WHERE org_id = $1
             GROUP BY date_trunc('month', order_date), order_id
           ) totals GROUP BY month ORDER BY month DESC LIMIT $2`,
    normalized: `SELECT month, round(avg(order_revenue), 2)::text AS average_order_value
                 FROM (
                   SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
                          o.order_id, sum(i.quantity * i.unit_price) AS order_revenue
                   FROM orders o JOIN order_items i USING (org_id, order_id)
                   WHERE o.org_id = $1
                   GROUP BY date_trunc('month', o.order_date), o.order_id
                 ) totals GROUP BY month ORDER BY month DESC LIMIT $2`,
  },
  revenue_by_category: {
    key: "category_id",
    flat: `SELECT category_id, category_name AS category,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY category_id, category_name
           ORDER BY sum(quantity * unit_price) DESC, category_id LIMIT $2`,
    normalized: `SELECT c.category_id, c.name AS category,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM categories c JOIN products p USING (org_id, category_id)
                 JOIN order_items i USING (org_id, product_id)
                 WHERE c.org_id = $1 GROUP BY c.category_id, c.name
                 ORDER BY sum(i.quantity * i.unit_price) DESC, c.category_id LIMIT $2`,
  },
  units_by_product: {
    key: "product_id",
    flat: `SELECT product_id, product_name AS product, sum(quantity)::int AS units_sold
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY product_id, product_name ORDER BY sum(quantity) DESC, product_id LIMIT $2`,
    normalized: `SELECT p.product_id, p.name AS product, sum(i.quantity)::int AS units_sold
                 FROM products p JOIN order_items i USING (org_id, product_id)
                 WHERE p.org_id = $1 GROUP BY p.product_id, p.name
                 ORDER BY sum(i.quantity) DESC, p.product_id LIMIT $2`,
  },
  customers_by_city: {
    key: "city",
    flat: `SELECT customer_city AS city, count(DISTINCT customer_id)::int AS customers,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY customer_city ORDER BY sum(quantity * unit_price) DESC, city LIMIT $2`,
    normalized: `SELECT c.city, count(DISTINCT c.customer_id)::int AS customers,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM customers c JOIN orders o USING (org_id, customer_id)
                 JOIN order_items i USING (org_id, order_id)
                 WHERE c.org_id = $1 GROUP BY c.city
                 ORDER BY sum(i.quantity * i.unit_price) DESC, c.city LIMIT $2`,
  },
  repeat_customers: {
    key: "customer_id",
    flat: `SELECT customer_id, customer_name AS customer, count(DISTINCT order_id)::int AS orders,
                  round(sum(quantity * unit_price), 2)::text AS revenue
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY customer_id, customer_name HAVING count(DISTINCT order_id) > 1
           ORDER BY count(DISTINCT order_id) DESC, customer_id LIMIT $2`,
    normalized: `SELECT c.customer_id, c.name AS customer, count(DISTINCT o.order_id)::int AS orders,
                        round(sum(i.quantity * i.unit_price), 2)::text AS revenue
                 FROM customers c JOIN orders o USING (org_id, customer_id)
                 JOIN order_items i USING (org_id, order_id)
                 WHERE c.org_id = $1 GROUP BY c.customer_id, c.name
                 HAVING count(DISTINCT o.order_id) > 1
                 ORDER BY count(DISTINCT o.order_id) DESC, c.customer_id LIMIT $2`,
  },
  largest_orders: {
    key: "order_id",
    flat: `SELECT order_id, to_char(order_date, 'YYYY-MM-DD') AS order_date,
                  customer_id, customer_name AS customer,
                  round(sum(quantity * unit_price), 2)::text AS order_total
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY order_id, order_date, customer_id, customer_name
           ORDER BY sum(quantity * unit_price) DESC, order_id LIMIT $2`,
    normalized: `SELECT o.order_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
                        o.customer_id, c.name AS customer,
                        round(sum(i.quantity * i.unit_price), 2)::text AS order_total
                 FROM orders o JOIN customers c USING (org_id, customer_id)
                 JOIN order_items i USING (org_id, order_id)
                 WHERE o.org_id = $1 GROUP BY o.order_id, o.order_date, o.customer_id, c.name
                 ORDER BY sum(i.quantity * i.unit_price) DESC, o.order_id LIMIT $2`,
  },
};

export async function answerBusinessQuestion(
  client: Client,
  orgId: string,
  question: BusinessQuestion,
  options: QueryOptions,
): Promise<SalesRow[]> {
  const result = await client.query(salesQueries[question].normalized, [orgId, options.limit]);
  return result.rows as SalesRow[];
}

export type OrderListOptions = {
  limit: number;
  cursor?: string;
  startDate?: string;
  endDate?: string;
  customerId?: string;
  productId?: string;
};

export type OrderPage = {
  orders: SalesRow[];
  nextCursor: string | null;
};

function encodeOrderCursor(orderDate: string, orderId: string): string {
  return btoa(`${orderDate}\n${orderId}`).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeOrderCursor(cursor: string): { orderDate: string; orderId: string } {
  try {
    const base64 = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const [orderDate, orderId, extra] = atob(base64).split("\n");
    if (extra !== undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(orderDate ?? "") || !/^[A-Za-z0-9._:-]{1,100}$/u.test(orderId ?? "")) {
      throw new Error("Invalid cursor");
    }
    return { orderDate: orderDate!, orderId: orderId! };
  } catch {
    throw new Error("The order cursor is invalid. Start again without a cursor.");
  }
}

const ORDER_LIST_SQL = `SELECT o.order_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
       o.customer_id, c.name AS customer,
       count(i.line_no)::int AS line_count,
       coalesce(round(sum(i.quantity * i.unit_price), 2), 0)::text AS order_total
FROM orders o
JOIN customers c USING (org_id, customer_id)
LEFT JOIN order_items i USING (org_id, order_id)
WHERE o.org_id = $1
  AND ($2::date IS NULL OR o.order_date >= $2::date)
  AND ($3::date IS NULL OR o.order_date <= $3::date)
  AND ($4::text IS NULL OR o.customer_id = $4::text)
  AND ($5::text IS NULL OR EXISTS (
    SELECT 1 FROM order_items product_filter
    WHERE product_filter.org_id = o.org_id
      AND product_filter.order_id = o.order_id
      AND product_filter.product_id = $5::text
  ))
  AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::text))
GROUP BY o.org_id, o.order_id, o.order_date, o.customer_id, c.name
ORDER BY o.order_date DESC, o.order_id DESC
LIMIT $8`;

export async function listOrders(
  client: Client,
  orgId: string,
  options: OrderListOptions,
): Promise<OrderPage> {
  const cursor = options.cursor ? decodeOrderCursor(options.cursor) : undefined;
  const result = await client.query(
    ORDER_LIST_SQL,
    [orgId, options.startDate ?? null, options.endDate ?? null, options.customerId ?? null,
      options.productId ?? null, cursor?.orderDate ?? null, cursor?.orderId ?? null, options.limit + 1],
  );
  const hasMore = result.rows.length > options.limit;
  const rows = result.rows.slice(0, options.limit) as SalesRow[];
  const last = rows.at(-1);
  return {
    orders: rows,
    nextCursor: hasMore && last
      ? encodeOrderCursor(String(last.order_date), String(last.order_id))
      : null,
  };
}

export type SalesSummaryGroup = "month" | "product" | "customer";

const summaryQuestion: Record<SalesSummaryGroup, BusinessQuestion> = {
  month: "monthly_revenue",
  product: "top_products",
  customer: "best_customers",
};

export async function getSalesSummary(
  client: Client,
  orgId: string,
  groupBy: SalesSummaryGroup,
  limit: number,
): Promise<SalesRow[]> {
  return answerBusinessQuestion(client, orgId, summaryQuestion[groupBy], { limit });
}

const COMPARE_ANOMALIES_SQL = `SELECT
  count(*) FILTER (WHERE position(';' in coalesce(order_products, '')) > 0)::int AS multivalue_product_cells,
  (SELECT count(*)::int FROM (
    SELECT customer_id FROM staging.flat_sales WHERE org_id = $1
    GROUP BY customer_id
    HAVING count(DISTINCT (customer_name, customer_email, customer_city)) > 1
  ) customer_conflicts) AS customers_with_conflicting_details,
  (SELECT count(*)::int FROM (
    SELECT product_id FROM staging.flat_sales WHERE org_id = $1
    GROUP BY product_id
    HAVING count(DISTINCT (product_name, category_id, category_name)) > 1
  ) product_conflicts) AS products_with_conflicting_details,
  (count(*) - count(DISTINCT customer_id))::int AS repeated_customer_rows,
  (count(*) - count(DISTINCT product_id))::int AS repeated_product_rows
FROM staging.flat_sales WHERE org_id = $1`;

/** Read SQL whose company predicate is also checked by the integration guard. */
export const BUSINESS_READ_SQL = [
  ...Object.values(salesQueries).flatMap((query) => [query.flat, query.normalized]),
  ORDER_LIST_SQL,
  COMPARE_ANOMALIES_SQL,
  "SELECT 1 FROM customers WHERE org_id = $1 AND customer_id = $2 FOR KEY SHARE",
  "SELECT product_id, current_price::text FROM products WHERE org_id = $1 AND product_id = ANY($2::text[]) FOR SHARE",
  `SELECT coalesce(round(sum(quantity * unit_price), 2), 0)::text AS order_total
   FROM order_items WHERE org_id = $1 AND order_id = $2`,
];

export type CreateOrderInput = {
  orderId: string;
  customerId: string;
  orderDate: string;
  items: Array<{ productId: string; quantity: number }>;
};

export type CreatedOrder = {
  orderId: string;
  customerId: string;
  orderDate: string;
  lineCount: number;
  orderTotal: string;
  items: Array<{ productId: string; quantity: number; unitPrice: string }>;
};

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationError";
  }
}

/**
 * The order ID is already used in this company.
 *
 * `submit_draft` uses this to tell a real error from its own retry: the draft's
 * order ID is fixed, so a second submit of the same draft lands here after the
 * order was already saved.
 */
export class OrderAlreadyExistsError extends OrderValidationError {
  constructor(message = "That order ID is already in use for your company. Choose a new order ID and try again.") {
    super(message);
    this.name = "OrderAlreadyExistsError";
  }
}

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

/** Validate company-owned references, capture current prices, and write atomically. */
export async function createOrder(
  client: Client,
  orgId: string,
  input: CreateOrderInput,
): Promise<CreatedOrder> {
  try {
    const customer = await client.query<{ name: string }>(
      "SELECT name FROM customers WHERE org_id = $1 AND customer_id = $2 FOR KEY SHARE",
      [orgId, input.customerId],
    );
    if (customer.rowCount !== 1) {
      throw new OrderValidationError("That customer is not available to your company. Check the customer ID and try again.");
    }
    const customerName = customer.rows[0]?.name ?? input.customerId;

    const productIds = input.items.map((item) => item.productId);
    const products = await client.query<{ product_id: string; current_price: string }>(
      "SELECT product_id, current_price::text FROM products WHERE org_id = $1 AND product_id = ANY($2::text[]) FOR SHARE",
      [orgId, productIds],
    );
    const prices = new Map(products.rows.map((row) => [row.product_id, row.current_price]));
    const unavailableProduct = productIds.find((productId) => !prices.has(productId));
    if (unavailableProduct) {
      throw new OrderValidationError("One or more products are not available to your company. Check the product IDs and try again.");
    }

    await client.query(
      "INSERT INTO orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4::date)",
      [orgId, input.orderId, input.customerId, input.orderDate],
    );
    for (const [index, item] of input.items.entries()) {
      await client.query(
        `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5, $6::numeric)`,
        [orgId, input.orderId, index + 1, item.productId, item.quantity, prices.get(item.productId)],
      );
    }

    const total = await client.query<{ order_total: string }>(
      `SELECT coalesce(round(sum(quantity * unit_price), 2), 0)::text AS order_total
       FROM order_items WHERE org_id = $1 AND order_id = $2`,
      [orgId, input.orderId],
    );
    const orderTotal = total.rows[0]?.order_total ?? "0.00";
    // Transactional outbox: the event is written in the same transaction as the
    // order, so a rolled-back order never sends an event.
    await emitEvent(client, orgId, "order.created", {
      orderId: input.orderId,
      orderTotal,
      customerName,
    });
    return {
      orderId: input.orderId,
      customerId: input.customerId,
      orderDate: input.orderDate,
      lineCount: input.items.length,
      orderTotal,
      items: input.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: prices.get(item.productId)!,
      })),
    };
  } catch (error) {
    if (error instanceof OrderValidationError) throw error;
    if (postgresErrorCode(error) === "23505") {
      throw new OrderAlreadyExistsError();
    }
    throw error;
  }
}

type BusinessComparison = {
  flat: SalesRow[];
  normalized: SalesRow[];
  match: boolean;
  differences: Array<{ key: string; flat: SalesRow | null; normalized: SalesRow | null }>;
  anomalies: {
    multivalueProductCells: number;
    customersWithConflictingDetails: number;
    productsWithConflictingDetails: number;
    repeatedCustomerRows: number;
    repeatedProductRows: number;
  };
};

export async function compareBusinessDesigns(
  client: Client,
  orgId: string,
  question: BusinessQuestion,
  options: QueryOptions,
): Promise<BusinessComparison> {
  const query = salesQueries[question];
  const flatResult = await client.query(query.flat, [orgId, options.limit]);
  const normalizedResult = await client.query(query.normalized, [orgId, options.limit]);
  const anomalyResult = await client.query(COMPARE_ANOMALIES_SQL, [orgId]);

  const flat = flatResult.rows as SalesRow[];
  const normalized = normalizedResult.rows as SalesRow[];
  const keyField = query.key;
  const flatByKey = new Map(flat.map((row) => [String(row[keyField]), row]));
  const normalizedByKey = new Map(normalized.map((row) => [String(row[keyField]), row]));
  const keys = [...new Set([...flatByKey.keys(), ...normalizedByKey.keys()])].sort();
  const differences = keys.flatMap((key) => {
    const flatRow = flatByKey.get(key) ?? null;
    const normalizedRow = normalizedByKey.get(key) ?? null;
    if (JSON.stringify(flatRow) === JSON.stringify(normalizedRow)) return [];
    return [{ key, flat: flatRow, normalized: normalizedRow }];
  });
  const rawAnomalies = anomalyResult.rows[0] as Record<string, number>;
  return {
    flat,
    normalized,
    match: differences.length === 0,
    differences,
    anomalies: {
      multivalueProductCells: rawAnomalies.multivalue_product_cells,
      customersWithConflictingDetails: rawAnomalies.customers_with_conflicting_details,
      productsWithConflictingDetails: rawAnomalies.products_with_conflicting_details,
      repeatedCustomerRows: rawAnomalies.repeated_customer_rows,
      repeatedProductRows: rawAnomalies.repeated_product_rows,
    },
  };
}

export type CustomerSearchResult = { customerId: string; name: string; email: string | null; city: string | null };

export async function findCustomers(
  client: Client,
  orgId: string,
  queryText: string,
  limit = 10,
): Promise<CustomerSearchResult[]> {
  const patterns = queryText
    .split(/[^A-Za-z0-9_-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const like = patterns.length ? patterns.map((p) => `%${p}%`) : [`%${queryText.trim()}%`];
  const res = await client.query(
    `SELECT customer_id, name, email, city
       FROM customers
      WHERE org_id = $1
        AND (name ILIKE ANY($2::text[]) OR city ILIKE ANY($2::text[]) OR customer_id ILIKE ANY($2::text[]) OR email ILIKE ANY($2::text[]))
      ORDER BY name
      LIMIT $3`,
    [orgId, like, limit],
  );
  return res.rows.map((r) => ({
    customerId: String(r.customer_id),
    name: String(r.name),
    email: (r.email as string | null) ?? null,
    city: (r.city as string | null) ?? null,
  }));
}

export type SalesKpi = {
  totalRevenue: number;
  totalOrders: number;
  averageOrderValue: number;
  latestMonth: string | null;
  latestMonthRevenue: number;
  priorMonthRevenue: number;
  changePercent: number | null;
};

export async function getSalesKpis(client: Client, orgId: string): Promise<SalesKpi> {
  const totalRes = await client.query(
    `SELECT coalesce(round(sum(i.quantity * i.unit_price), 2), 0)::numeric AS revenue,
            count(DISTINCT o.order_id)::int AS orders
       FROM orders o JOIN order_items i USING (org_id, order_id)
      WHERE o.org_id = $1`,
    [orgId],
  );
  const tr = totalRes.rows[0] as { revenue: string; orders: number };
  const totalRevenue = Number(tr.revenue ?? 0);
  const totalOrders = Number(tr.orders ?? 0);
  const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

  const monthlyRes = await client.query(
    `SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
            round(sum(i.quantity * i.unit_price), 2)::numeric AS revenue
       FROM orders o JOIN order_items i USING (org_id, order_id)
      WHERE o.org_id = $1
      GROUP BY date_trunc('month', o.order_date)
      ORDER BY month DESC
      LIMIT 2`,
    [orgId],
  );
  const rows = monthlyRes.rows as Array<{ month: string; revenue: string }>;
  const latestMonth = rows[0]?.month ?? null;
  const latestMonthRevenue = rows[0] ? Number(rows[0].revenue) : 0;
  const priorMonthRevenue = rows[1] ? Number(rows[1].revenue) : 0;
  const changePercent = rows[1] && Number(rows[1].revenue) !== 0
    ? ((Number(rows[0].revenue) - Number(rows[1].revenue)) / Number(rows[1].revenue)) * 100
    : null;
  return { totalRevenue, totalOrders, averageOrderValue, latestMonth, latestMonthRevenue, priorMonthRevenue, changePercent };
}

export async function describeSalesSchema(client: Client): Promise<{
  tables: Array<{
    schema_name: string;
    table_name: string;
    columns: Array<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>;
    keys: Array<{ constraint_name: string; constraint_type: string; column_name: string; referenced_table: string | null; referenced_column: string | null }>;
  }>;
}> {
  const tableRefs = [
    "staging.flat_sales", "staging.order_product_list_items", "staging.sales_1nf",
    "staging.orders_2nf", "staging.products_2nf", "staging.order_items_2nf",
    "public.customers", "public.categories", "public.products", "public.orders", "public.order_items",
  ];
  const columnsResult = await client.query(
      `SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema || '.' || table_name = ANY($1::text[])
       ORDER BY table_schema, table_name, ordinal_position`,
      [tableRefs],
  );
  const keysResult = await client.query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type,
              kcu.column_name, ccu.table_name AS referenced_table,
              ccu.column_name AS referenced_column
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
        AND tc.table_name = kcu.table_name
       LEFT JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
       WHERE tc.table_schema || '.' || tc.table_name = ANY($1::text[])
         AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
       ORDER BY tc.table_schema, tc.table_name, tc.constraint_type, tc.constraint_name, kcu.ordinal_position`,
      [tableRefs],
  );

  const tables = tableRefs.map((tableRef) => {
    const [schemaName, tableName] = tableRef.split(".");
    return {
    schema_name: schemaName!,
    table_name: tableName,
    columns: columnsResult.rows
      .filter((row) => row.table_schema === schemaName && row.table_name === tableName)
      .map((row) => ({
        column_name: String(row.column_name),
        data_type: String(row.data_type),
        is_nullable: String(row.is_nullable),
        column_default: row.column_default === null ? null : String(row.column_default),
      })),
    keys: keysResult.rows
      .filter((row) => row.table_schema === schemaName && row.table_name === tableName)
      .map((row) => ({
        constraint_name: String(row.constraint_name),
        constraint_type: String(row.constraint_type),
        column_name: String(row.column_name),
        referenced_table: row.referenced_table === null ? null : String(row.referenced_table),
        referenced_column: row.referenced_column === null ? null : String(row.referenced_column),
      })),
  };
  });
  return { tables };
}

/** Copy demo rows by reading and writing in separate tenant-scoped transactions. */
export async function copyDemoSalesToOrg(client: Client, orgId: string): Promise<void> {
  if (!orgId || orgId === "org_demo") throw new Error("Choose your company id, not the demo company id.");

  await withTenantTransaction(client, { orgId: "org_demo" }, async () => {
    await client.query(`CREATE TEMP TABLE seed_flat ON COMMIT PRESERVE ROWS AS
      SELECT order_id, line_no, order_date, customer_id, customer_name, customer_email,
             customer_city, product_id, product_name, category_id, category_name,
             order_products, quantity, unit_price
      FROM staging.flat_sales WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_product_lists ON COMMIT PRESERVE ROWS AS
      SELECT order_id, list_position, product_name FROM staging.order_product_list_items
      WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_sales_1nf ON COMMIT PRESERVE ROWS AS
      SELECT order_id, line_no, order_date, customer_id, customer_name, customer_email,
             customer_city, product_id, product_name, category_id, category_name,
             quantity, unit_price FROM staging.sales_1nf WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_orders_2nf ON COMMIT PRESERVE ROWS AS
      SELECT order_id, customer_id, customer_name, customer_email, customer_city, order_date
      FROM staging.orders_2nf WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_products_2nf ON COMMIT PRESERVE ROWS AS
      SELECT product_id, product_name, category_id, category_name, current_price
      FROM staging.products_2nf WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_order_items_2nf ON COMMIT PRESERVE ROWS AS
      SELECT order_id, line_no, product_id, quantity, unit_price
      FROM staging.order_items_2nf WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_categories ON COMMIT PRESERVE ROWS AS
      SELECT category_id, name FROM categories WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_customers ON COMMIT PRESERVE ROWS AS
      SELECT customer_id, name, email, city FROM customers WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_products ON COMMIT PRESERVE ROWS AS
      SELECT product_id, category_id, name, current_price, description FROM products WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_orders ON COMMIT PRESERVE ROWS AS
      SELECT order_id, customer_id, order_date FROM orders WHERE org_id = 'org_demo'`);
    await client.query(`CREATE TEMP TABLE seed_order_items ON COMMIT PRESERVE ROWS AS
      SELECT order_id, line_no, product_id, quantity, unit_price FROM order_items
      WHERE org_id = 'org_demo'`);
  });

  await withTenantTransaction(client, { orgId }, async () => {
    await client.query(`INSERT INTO staging.flat_sales (
      org_id, order_id, line_no, order_date, customer_id, customer_name, customer_email,
      customer_city, product_id, product_name, category_id, category_name,
      order_products, quantity, unit_price)
      SELECT $1, order_id, line_no, order_date, customer_id, customer_name, customer_email,
             customer_city, product_id, product_name, category_id, category_name,
             order_products, quantity, unit_price FROM seed_flat
      ON CONFLICT (org_id, order_id, line_no) DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO staging.order_product_list_items (org_id, order_id, list_position, product_name)
      SELECT $1, order_id, list_position, product_name FROM seed_product_lists
      ON CONFLICT (org_id, order_id, list_position) DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO staging.sales_1nf (
      org_id, order_id, line_no, order_date, customer_id, customer_name, customer_email,
      customer_city, product_id, product_name, category_id, category_name, quantity, unit_price)
      SELECT $1, order_id, line_no, order_date, customer_id, customer_name, customer_email,
             customer_city, product_id, product_name, category_id, category_name, quantity, unit_price
      FROM seed_sales_1nf AS source
      WHERE NOT EXISTS (
        SELECT 1 FROM staging.sales_1nf existing
        WHERE existing.org_id = $1 AND existing.order_id = source.order_id AND existing.line_no = source.line_no
      )`, [orgId]);
    await client.query(`INSERT INTO staging.orders_2nf (
      org_id, order_id, customer_id, customer_name, customer_email, customer_city, order_date)
      SELECT $1, order_id, customer_id, customer_name, customer_email, customer_city, order_date
      FROM seed_orders_2nf ON CONFLICT (org_id, order_id) DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO staging.products_2nf (
      org_id, product_id, product_name, category_id, category_name, current_price)
      SELECT $1, product_id, product_name, category_id, category_name, current_price
      FROM seed_products_2nf ON CONFLICT (org_id, product_id) DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO staging.order_items_2nf (
      org_id, order_id, line_no, product_id, quantity, unit_price)
      SELECT $1, order_id, line_no, product_id, quantity, unit_price
      FROM seed_order_items_2nf ON CONFLICT (org_id, order_id, line_no) DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO categories (org_id, category_id, name)
      SELECT $1, category_id, name FROM seed_categories ON CONFLICT DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO customers (org_id, customer_id, name, email, city)
      SELECT $1, customer_id, name, email, city FROM seed_customers ON CONFLICT DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO products (org_id, product_id, category_id, name, current_price, description)
      SELECT $1, product_id, category_id, name, current_price, description FROM seed_products ON CONFLICT DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO orders (org_id, order_id, customer_id, order_date)
      SELECT $1, order_id, customer_id, order_date FROM seed_orders ON CONFLICT DO NOTHING`, [orgId]);
    await client.query(`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
      SELECT $1, order_id, line_no, product_id, quantity, unit_price FROM seed_order_items ON CONFLICT DO NOTHING`, [orgId]);
  });
}
