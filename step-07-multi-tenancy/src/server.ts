import { McpServer, type ServerNotifier } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { forTenantEnv } from "./database";
import type { Tenant } from "./tenant";
import { tenantKey } from "./tenant";
import {
  answerBusinessQuestion,
  BUSINESS_QUESTIONS,
  compareBusinessDesigns,
  createOrder,
  describeSalesSchema,
  getSalesSummary,
  listOrders,
  OrderValidationError,
} from "./sales-data";

// Tenant type is imported from ./tenant (includes tier).

const SERVER_INFO = { name: "learn-mcp-step-07", version: "0.1.0" } as const;
const emptyOutput = z.object({});
const questionSchema = z.enum(BUSINESS_QUESTIONS).describe("A supported named question. Choose an enum value; SQL text is not accepted.");
const limitSchema = z
  .number({ error: "Pass a whole-number limit from 1 to 20." })
  .int("Pass a whole-number limit from 1 to 20.")
  .min(1, "The limit must be at least 1.")
  .max(20, "The limit cannot exceed 20.")
  .default(10);

function requireTenant(authInfo: unknown): Tenant {
  const tenant = (authInfo as { tenant?: Tenant } | undefined)?.tenant;
  if (!tenant?.orgId || !tenant?.userId || !tenant?.role) {
    throw new Error("Missing verified tenant. The /mcp route must authenticate before tools run.");
  }
  return tenant;
}

function databaseError(error: unknown): { content: [{ type: "text"; text: string }]; isError: true } {
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown";
  // Do not log driver messages: PostgreSQL can include row values in errors.
  console.error("Sales database request failed", code);
  return {
    content: [{ type: "text", text: "The sales database request failed. Check the Neon connection and try again." }],
    isError: true,
  };
}

/** Build one request's MCP tools from the tenant resolved by the auth layer. */
export function createServer(_notifier?: ServerNotifier, authInfo?: unknown): McpServer {
  const tenant = requireTenant(authInfo);
  const server = new McpServer(
    SERVER_INFO,
    {
      capabilities: { logging: {} },
      instructions:
        "A sales assistant for Stockroom. The signed-in company comes only from the verified token and is rechecked in D1 for each request. Use list_orders for bounded, filtered order pages; get_sales_summary for compact monthly, product, or customer totals; and create_order to place a validated order for that company. Use describe_schema to inspect tables and keys; answer_business_question accepts only named questions and runs fixed parameterized SQL. compare_designs checks the flat import against normalized tables. Never invent or accept SQL, company IDs, or prices. D1 stores sign-in data; Neon stores sales data.",
    },
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe sales schema",
      description: "Use this when the user asks what sales data is available or how the database is structured. Returns each sales table's columns, types, nullability, primary keys, foreign keys and unique keys; it does not return company sales rows.",
      inputSchema: emptyOutput,
      outputSchema: z.object({ tables: z.array(z.object({
        schema_name: z.string(),
        table_name: z.string(),
        columns: z.array(z.object({
          column_name: z.string(), data_type: z.string(), is_nullable: z.string(), column_default: z.string().nullable(),
        })),
        keys: z.array(z.object({
          constraint_name: z.string(), constraint_type: z.string(), column_name: z.string(),
          referenced_table: z.string().nullable(), referenced_column: z.string().nullable(),
        })),
      })) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const { tables } = await forTenantEnv(env, tenant, describeSalesSchema);
        return {
          content: [{ type: "text", text: tables.map((table) => {
            const columns = table.columns.map((column) => `${column.column_name} ${column.data_type}${column.is_nullable === "NO" ? " NOT NULL" : ""}`).join(", ");
            const keys = table.keys.map((key) => `${key.constraint_type}: ${key.column_name}${key.referenced_table ? ` → ${key.referenced_table}.${key.referenced_column}` : ""}`).join("; ");
            return `${table.schema_name}.${table.table_name} (${columns})${keys ? `\n  ${keys}` : ""}`;
          }).join("\n") }],
          structuredContent: { tables },
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  const questionArgs = z.object({ question: questionSchema, limit: limitSchema });
  const businessRows = z.array(z.record(z.string(), z.unknown()));
  const dateFilter = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Use a date in YYYY-MM-DD format.")
    .refine((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, "Pass a real calendar date.");
  const orderListArgs = z.object({
    startDate: dateFilter.optional().describe("Optional inclusive order date lower bound, YYYY-MM-DD."),
    endDate: dateFilter.optional().describe("Optional inclusive order date upper bound, YYYY-MM-DD."),
    customerId: z.string().trim().min(1).max(100).optional().describe("Optional customer ID."),
    productId: z.string().trim().min(1).max(100).optional().describe("Optional product ID; returns orders containing that product."),
    cursor: z.string().min(1).max(256).optional().describe("Opaque cursor returned by the previous page."),
    limit: z.number().int().min(1).max(20).default(10).describe("Maximum number of orders to return (1–20)."),
  }).refine((args) => !args.startDate || !args.endDate || args.startDate <= args.endDate, {
    message: "startDate must be on or before endDate.",
    path: ["startDate"],
  });

  server.registerTool(
    "list_orders",
    {
      title: "List company orders",
      description: "List up to 20 orders for the signed-in company, newest first. Optionally filter by inclusive date range, customer ID, or product ID. Use the returned nextCursor to fetch the next page; omit it to start over. Product filtering selects orders containing that product while totals still cover the full order. Never pass a company ID or SQL.",
      inputSchema: orderListArgs,
      outputSchema: z.object({ orders: businessRows, nextCursor: z.string().nullable() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ startDate, endDate, customerId, productId, cursor, limit }) => {
      try {
        const page = await forTenantEnv(env, tenant, (client) =>
          listOrders(client, tenant.orgId, { startDate, endDate, customerId, productId, cursor, limit }),
        );
        return {
          content: [{ type: "text", text: page.orders.length ? JSON.stringify(page) : "No matching orders were found for this company." }],
          structuredContent: page,
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  const summaryArgs = z.object({
    groupBy: z.enum(["month", "product", "customer"]).describe("Group totals by month, product, or customer."),
    limit: limitSchema.describe("Maximum number of groups to return (1–20)."),
  });
  server.registerTool(
    "get_sales_summary",
    {
      title: "Summarize company sales",
      description: "Return a compact top set of sales totals grouped by month, product, or customer for the signed-in company. Product rows include units and revenue; customer rows include order counts and revenue. Choose one grouping and a limit from 1 to 20. Never pass a company ID or SQL.",
      inputSchema: summaryArgs,
      outputSchema: z.object({ groupBy: z.enum(["month", "product", "customer"]), count: z.number().int(), rows: businessRows }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ groupBy, limit }) => {
      try {
        const rows = await forTenantEnv(env, tenant, (client) =>
          getSalesSummary(client, tenant.orgId, groupBy, limit),
        );
        const result = { groupBy, count: rows.length, rows };
        return {
          content: [{ type: "text", text: rows.length ? JSON.stringify(result) : "No sales were found for this company." }],
          structuredContent: result,
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  const companyIdInput = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._:-]+$/u);
  const createOrderArgs = z.object({
    orderId: companyIdInput.describe("A new order ID, unique within your company."),
    customerId: companyIdInput.describe("An existing customer ID in your company."),
    orderDate: dateFilter.describe("Order date in YYYY-MM-DD format."),
    items: z.array(z.object({
      productId: companyIdInput.describe("An existing product ID in your company."),
      quantity: z.number().int().min(1).max(100_000).describe("Whole number of units to order (1–100000)."),
    }).strict()).min(1).max(50).describe("Between 1 and 50 order lines."),
  }).strict().refine((input) => new Set(input.items.map((item) => item.productId)).size === input.items.length, {
    message: "List each product once; combine quantities for duplicate product IDs.",
    path: ["items"],
  });
  const createdOrderSchema = z.object({
    orderId: z.string(),
    customerId: z.string(),
    orderDate: z.string(),
    lineCount: z.number().int(),
    orderTotal: z.string(),
    items: z.array(z.object({ productId: z.string(), quantity: z.number().int(), unitPrice: z.string() })),
  });

  server.registerTool(
    "create_order",
    {
      title: "Create a company order",
      description: "Create an order for the signed-in company. Supply a new order ID, an existing customer ID, an order date, and 1–50 unique product lines with whole-number quantities. The server checks company ownership, uses each product's current price, and inserts the order and all lines atomically. If validation fails, fix the reported customer, product, date, quantity, or duplicate order ID and retry with the same intent. Never pass org IDs or prices.",
      inputSchema: createOrderArgs,
      outputSchema: createdOrderSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ orderId, customerId, orderDate, items }) => {
      try {
        const created = await forTenantEnv(env, tenant, (client) =>
          createOrder(client, tenant.orgId, { orderId, customerId, orderDate, items }),
        );
        return {
          content: [{ type: "text", text: `Created order ${created.orderId} for ${created.orderTotal} across ${created.lineCount} line(s).` }],
          structuredContent: created,
        };
      } catch (error) {
        if (error instanceof OrderValidationError) {
          return { content: [{ type: "text", text: `Order not created: ${error.message}` }], isError: true };
        }
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales question",
      description: "Use this for one of the supported sales questions: monthly revenue, top products, best customers, orders by month, average order value by month, revenue by category, units by product, customers by city, repeat customers or largest orders. Choose the matching question enum and a result limit. It returns only the signed-in company's rows using fixed parameterized SQL; never pass SQL.",
      inputSchema: questionArgs,
      outputSchema: z.object({ question: questionSchema, count: z.number().int(), rows: businessRows }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, limit }) => {
      try {
        const rows = await forTenantEnv(env, tenant, (client) =>
          answerBusinessQuestion(client, tenant.orgId, question, { limit }),
        );
        return {
          content: [{ type: "text", text: rows.length ? JSON.stringify(rows) : "No matching sales were found for this company." }],
          structuredContent: { question, count: rows.length, rows },
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare flat and normalized sales",
      description: "Use this to explain whether the raw spreadsheet and normalized tables produce the same answer, or to investigate repeated facts and import anomalies. Select one supported question and result limit; it compares up to that many rows from each design and reports row-level differences plus whole-company counts of multi-value cells and conflicting/repeated customer or product facts. It runs fixed SQL only; never pass SQL.",
      inputSchema: questionArgs,
      outputSchema: z.object({
        question: questionSchema,
        match: z.boolean(),
        flat: businessRows,
        normalized: businessRows,
        differences: z.array(z.object({ key: z.string(), flat: businessRows.element.nullable(), normalized: businessRows.element.nullable() })),
        anomalies: z.object({
          multivalueProductCells: z.number().int(),
          customersWithConflictingDetails: z.number().int(),
          productsWithConflictingDetails: z.number().int(),
          repeatedCustomerRows: z.number().int(),
          repeatedProductRows: z.number().int(),
        }),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, limit }) => {
      try {
        const comparison = await forTenantEnv(env, tenant, (client) =>
          compareBusinessDesigns(client, tenant.orgId, question, { limit }),
        );
        return {
          content: [{ type: "text", text: `The flat and normalized results ${comparison.match ? "match" : `differ in ${comparison.differences.length} row(s)`}. Import anomaly counts: ${JSON.stringify(comparison.anomalies)}.` }],
          structuredContent: { question, ...comparison },
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "List members of the signed-in company and their roles. Admin-only. Reads auth records from D1.",
      inputSchema: emptyOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      if (tenant.role !== "admin") {
        return { content: [{ type: "text", text: `403 Forbidden: this tool is admin-only. Your current role is ${tenant.role}.` }], isError: true };
      }
      const result = await env.DB.prepare(
        "select m.user_id as userId, u.email as email, u.name as name, m.role as role " +
          "from member m left join user u on u.id = m.user_id " +
          "where m.organization_id = ?1 order by m.created_at asc",
      ).bind(tenant.orgId).all<{ userId: string; email: string | null; name: string | null; role: string }>();
      const members = (result.results ?? []).map((row) => ({ userId: row.userId, email: row.email, name: row.name, role: row.role }));
      return {
        content: [{ type: "text", text: members.length ? members.map((member) => `${member.name || member.email || member.userId} — ${member.role}`).join("\n") : "No members found for this company." }],
        structuredContent: { orgId: tenant.orgId, members },
      };
    },
  );

  // --- Company tools (prompt 5) ---

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description: "List the companies (organizations) the signed-in user belongs to, with their role in each. Read-only. To work in a different company, reconnect and approve access to that company; no tool changes the company a token speaks for.",
      inputSchema: emptyOutput,
      outputSchema: z.object({ companies: z.array(z.object({ orgId: z.string(), name: z.string().nullable(), slug: z.string().nullable(), role: z.string() })) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const result = await env.DB.prepare(
          "select m.organization_id as orgId, o.name as name, o.slug as slug, m.role as role " +
            "from member m left join organization o on o.id = m.organization_id " +
            "where m.user_id = ?1 order by m.created_at asc",
        ).bind(tenant.userId).all<{ orgId: string; name: string | null; slug: string | null; role: string }>();
        const companies = (result.results ?? []).map((row) => ({ orgId: row.orgId, name: row.name, slug: row.slug, role: row.role }));
        return {
          content: [{ type: "text", text: companies.length ? companies.map((c) => `${c.name || c.orgId} — ${c.role}`).join("\n") : "You do not belong to any company yet." }],
          structuredContent: { companies },
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description: "Return the signed-in company's settings: currency, fiscal year start and sales threshold. Read-only. Results are cached per company.",
      inputSchema: emptyOutput,
      outputSchema: z.object({ currency: z.string(), fiscalYearStart: z.string(), salesThreshold: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const cacheKey = tenantKey(tenant, "settings");
      try {
        const cached = await env.KV.get(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as { currency: string; fiscalYearStart: string; salesThreshold: number };
          return { content: [{ type: "text", text: JSON.stringify(parsed) }], structuredContent: parsed };
        }
      } catch {
        // Ignore cache errors and fall through to the database.
      }
      try {
        const row = await forTenantEnv(env, tenant, async (client) => {
          const res = await client.query(
            "SELECT currency, fiscal_year_start, sales_threshold FROM staging.company_settings WHERE org_id = $1",
            [tenant.orgId],
          );
          return res.rows[0] as { currency: string; fiscal_year_start: string; sales_threshold: string | number } | undefined;
        });
        const settings = row
          ? { currency: row.currency, fiscalYearStart: row.fiscal_year_start, salesThreshold: Number(row.sales_threshold) }
          : { currency: "USD", fiscalYearStart: "01-01", salesThreshold: 0 };
        try {
          await env.KV.put(cacheKey, JSON.stringify(settings));
        } catch {
          // Cache write failure is non-fatal.
        }
        return { content: [{ type: "text", text: JSON.stringify(settings) }], structuredContent: settings };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  const settingsArgs = z.object({
    currency: z.string().trim().min(1).max(8).optional().describe("ISO currency code, e.g. USD."),
    fiscalYearStart: z.string().regex(/^\d{2}-\d{2}$/u, "Use MM-DD format.").optional().describe("Fiscal year start as MM-DD."),
    salesThreshold: z.number().min(0).max(1_000_000_000).optional().describe("Sales threshold number."),
  }).strict();

  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings",
      description: "Update the signed-in company's settings: currency, fiscal year start or sales threshold. Admin only. Clears the per-company settings cache.",
      inputSchema: settingsArgs,
      outputSchema: z.object({ currency: z.string(), fiscalYearStart: z.string(), salesThreshold: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ currency, fiscalYearStart, salesThreshold }) => {
      if (tenant.role !== "admin") {
        return { content: [{ type: "text", text: `403 Forbidden: this tool is admin-only. Your current role is ${tenant.role}.` }], isError: true };
      }
      try {
        const current = await forTenantEnv(env, tenant, async (client) => {
          const res = await client.query(
            "SELECT currency, fiscal_year_start, sales_threshold FROM staging.company_settings WHERE org_id = $1",
            [tenant.orgId],
          );
          return res.rows[0] as { currency: string; fiscal_year_start: string; sales_threshold: string | number } | undefined;
        });
        const next = {
          currency: currency ?? current?.currency ?? "USD",
          fiscalYearStart: fiscalYearStart ?? current?.fiscal_year_start ?? "01-01",
          salesThreshold: salesThreshold ?? (current ? Number(current.sales_threshold) : 0),
        };
        await forTenantEnv(env, tenant, async (client) => {
          await client.query(
            "INSERT INTO staging.company_settings (org_id, currency, fiscal_year_start, sales_threshold, updated_at) " +
              "VALUES ($1, $2, $3, $4, now()) " +
              "ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency, fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold, updated_at = now()",
            [tenant.orgId, next.currency, next.fiscalYearStart, next.salesThreshold],
          );
        });
        try {
          await env.KV.delete(tenantKey(tenant, "settings"));
        } catch {
          // Cache clear failure is non-fatal.
        }
        return { content: [{ type: "text", text: JSON.stringify(next) }], structuredContent: next };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  const inviteArgs = z.object({
    email: z.string().trim().email().max(254).describe("Email address of the person to invite."),
    role: z.enum(["member", "admin"]).default("member").describe("Role to grant on acceptance."),
  }).strict();

  server.registerTool(
    "invite_member",
    {
      title: "Invite a member",
      description: "Invite a person to the signed-in company by email. Admin only. The server sends no email; share the invitation id with the invitee, who accepts it on the server's signed-in accept-invitation page. The invitee's verified email must match the invitation.",
      inputSchema: inviteArgs,
      outputSchema: z.object({ invitationId: z.string(), email: z.string(), role: z.string(), status: z.string(), expiresAt: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ email, role }) => {
      if (tenant.role !== "admin") {
        return { content: [{ type: "text", text: `403 Forbidden: this tool is admin-only. Your current role is ${tenant.role}.` }], isError: true };
      }
      try {
        const invitationId = crypto.randomUUID().replace(/-/g, "");
        const now = Date.now();
        const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
        await env.DB.prepare(
          "insert into invitation (id, organization_id, email, role, status, expires_at, inviter_id, created_at) values (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7)",
        ).bind(invitationId, tenant.orgId, email, role, expiresAt, tenant.userId, now).run();
        const result = { invitationId, email, role, status: "pending", expiresAt };
        return { content: [{ type: "text", text: `Invited ${email} as ${role}. Invitation id: ${invitationId}.` }], structuredContent: result };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove a member",
      description: "Remove a member from the signed-in company. Admin only. The removed person loses access on their next call, even with a still-valid token.",
      inputSchema: z.object({ email: z.string().trim().email().max(254).describe("Email of the member to remove.") }).strict(),
      outputSchema: z.object({ email: z.string(), removed: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ email }) => {
      if (tenant.role !== "admin") {
        return { content: [{ type: "text", text: `403 Forbidden: this tool is admin-only. Your current role is ${tenant.role}.` }], isError: true };
      }
      try {
        const userRow = await env.DB.prepare("select id from user where email = ?1 limit 1").bind(email).first<{ id: string }>();
        if (!userRow) {
          return { content: [{ type: "text", text: `${email} is not a member.` }], structuredContent: { email, removed: false } };
        }
        if (userRow.id === tenant.userId) {
          return { content: [{ type: "text", text: "You cannot remove yourself." }], isError: true };
        }
        const result = await env.DB.prepare(
          "delete from member where organization_id = ?1 and user_id = ?2",
        ).bind(tenant.orgId, userRow.id).run();
        const removed = (result.meta?.changes ?? 0) > 0;
        return { content: [{ type: "text", text: removed ? `Removed ${email}.` : `${email} was not a member.` }], structuredContent: { email, removed } };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  server.registerTool(
    "whoami",
    {
      title: "Who am I",
      description: "Show the signed-in user's verified user id, company id and current role. Read-only.",
      inputSchema: emptyOutput,
      outputSchema: z.object({ userId: z.string(), orgId: z.string(), role: z.string(), tier: z.string(), dbBinding: z.string().nullable(), email: z.string().nullable() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => ({
      content: [{ type: "text", text: `Signed in as ${tenant.email ?? tenant.userId}; company ${tenant.orgId}; role ${tenant.role}; tier ${tenant.tier}; database ${tenant.dbBinding ?? "HYPERDRIVE"}.` }],
      structuredContent: { userId: tenant.userId, orgId: tenant.orgId, role: tenant.role, tier: tenant.tier, dbBinding: tenant.dbBinding ?? null, email: tenant.email ?? null },
    }),
  );

  return server;
}
