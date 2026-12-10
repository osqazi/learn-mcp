import { McpServer, type ServerNotifier } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { withDatabase } from "./database";
import {
  answerBusinessQuestion,
  BUSINESS_QUESTIONS,
  compareBusinessDesigns,
  describeSalesSchema,
} from "./sales-data";

type Tenant = { userId: string; orgId: string; role: string; email?: string };

const SERVER_INFO = { name: "learn-mcp-step-05", version: "0.1.0" } as const;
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
  const message = error instanceof Error ? error.message : "Unknown database error";
  console.error("Sales database request failed", message);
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
        "A read-only sales assistant for Stockroom. The signed-in company comes only from the verified token and is rechecked in D1 for each request. Use describe_schema to inspect tables and keys; answer_business_question accepts only named questions and runs fixed parameterized SQL. compare_designs checks the flat import against normalized tables. Never invent or accept SQL. D1 stores sign-in data; Neon stores sales data.",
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
        const { tables } = await withDatabase(env.DATABASE_URL, describeSalesSchema);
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
        const rows = await withDatabase(env.DATABASE_URL, (client) =>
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
        const comparison = await withDatabase(env.DATABASE_URL, (client) =>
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

  server.registerTool(
    "whoami",
    {
      title: "Who am I",
      description: "Show the signed-in user's verified user id, company id and current role. Read-only.",
      inputSchema: emptyOutput,
      outputSchema: z.object({ userId: z.string(), orgId: z.string(), role: z.string(), email: z.string().nullable() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => ({
      content: [{ type: "text", text: `Signed in as ${tenant.email ?? tenant.userId}; company ${tenant.orgId}; role ${tenant.role}.` }],
      structuredContent: { userId: tenant.userId, orgId: tenant.orgId, role: tenant.role, email: tenant.email ?? null },
    }),
  );

  return server;
}
