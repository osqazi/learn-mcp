/**
 * Queue consumers for bulk order imports (step 13).
 *
 * Two consumers run in this Worker's queue() handler:
 * - the order-imports queue: validate each CSV row, re-check the user's
 *   membership and role in D1, and write valid orders through the tenant
 *   router (forTenantEnv), so row-level security applies. Failed rows are
 *   recorded with a reason.
 * - the dead-letter queue: mark the rows of messages that ran out of retries
 *   as failed, so their import can finish instead of waiting forever.
 *
 * Delivery is at least once, so every write is idempotent: an import row is
 * keyed by (org_id, import_id, row_no). A row already in import_rows is
 * skipped, and the order insert and its import_rows record commit in the same
 * transaction.
 */
import type { Client } from "pg";
import { z } from "zod";
import { planStillCovers, readCompanyPlan } from "./billing";
import { forTenantEnv } from "./database";
import {
  IMPORT_COLUMNS,
  IMPORT_BATCH_SIZE,
  type ImportRow,
  type OrderImportMessage,
} from "./imports";
import { createOrder, OrderAlreadyExistsError, OrderValidationError } from "./sales-data";
import type { Tenant, TenantTier } from "./tenant";

/** The part of the Worker's env the queue consumers need. */
export type ImportConsumerEnv = {
  DB: D1Database;
  HYPERDRIVE: Hyperdrive;
  HYPERDRIVE_ENTERPRISE?: Hyperdrive;
};

/** Roles that may import orders. Admins and members can both place orders. */
const IMPORT_ROLES: ReadonlySet<string> = new Set(["member", "admin"]);

/** Row values follow the same rules as create_order's input schema. */
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/u;
const MAX_QUANTITY = 100_000;

/** Reason stored on the rows of a message the dead-letter queue received. */
export const DEAD_LETTER_REASON =
  "The batch failed 5 times and was moved to the dead-letter queue, so this row was not saved.";

const rowSchema = z.object({
  rowNo: z.number().int().min(1),
  fields: z.array(z.string()),
});

const messageSchema = z.object({
  orgId: z.string().min(1),
  userId: z.string().min(1),
  requestId: z.string().min(1),
  importId: z.string().min(1),
  batchNo: z.number().int().min(1),
  // Older messages in flight before the plan field existed are treated as Free.
  plan: z.enum(["free", "pro", "team"]).default("free"),
  rows: z.array(rowSchema).min(1).max(IMPORT_BATCH_SIZE),
});

type ValidRow = {
  orderId: string;
  customerId: string;
  orderDate: string;
  productId: string;
  quantity: number;
};

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

/** Log only an error code: PostgreSQL messages can contain row values. */
function errorCode(error: unknown): string {
  return postgresErrorCode(error) ?? "unknown";
}

function short(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/** Check one CSV row. A bad value is a row failure, never a retry. */
function validateRow(fields: string[]): { ok: true; row: ValidRow } | { ok: false; reason: string } {
  if (fields.length !== IMPORT_COLUMNS.length) {
    return {
      ok: false,
      reason: `Expected ${IMPORT_COLUMNS.length} columns (${IMPORT_COLUMNS.join(",")}), found ${fields.length}.`,
    };
  }
  const [orderId, customerId, orderDate, productId, quantityText] = fields.map((value) => value.trim());
  if (!ID_PATTERN.test(orderId ?? "")) {
    return { ok: false, reason: "order_id is empty or has characters that are not allowed. Use 1–100 letters, digits, or . _ : -." };
  }
  if (!ID_PATTERN.test(customerId ?? "")) {
    return { ok: false, reason: "customer_id is empty or has characters that are not allowed. Use 1–100 letters, digits, or . _ : -." };
  }
  if (!isRealDate(orderDate ?? "")) {
    return { ok: false, reason: `order_date "${short(orderDate ?? "")}" is not a real date. Use YYYY-MM-DD.` };
  }
  if (!ID_PATTERN.test(productId ?? "")) {
    return { ok: false, reason: "product_id is empty or has characters that are not allowed. Use 1–100 letters, digits, or . _ : -." };
  }
  if (!/^\d+$/u.test(quantityText ?? "")) {
    return { ok: false, reason: `quantity "${short(quantityText ?? "")}" is not a whole number from 1 to ${MAX_QUANTITY}.` };
  }
  const quantity = Number(quantityText);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    return { ok: false, reason: `quantity ${quantityText} is not a whole number from 1 to ${MAX_QUANTITY}.` };
  }
  return { ok: true, row: { orderId: orderId!, customerId: customerId!, orderDate: orderDate!, productId: productId!, quantity } };
}

/**
 * Recount the import's rows from import_rows and move its status forward.
 * Counting from the table makes repeated deliveries harmless. A refused or
 * failed import keeps its status.
 */
async function finalizeImport(client: Client, orgId: string, importId: string): Promise<void> {
  await client.query(
    `UPDATE imports i
     SET rows_done = counts.done,
         rows_failed = counts.failed,
         status = CASE
           WHEN i.status IN ('refused', 'failed') THEN i.status
           WHEN counts.total >= i.total_rows THEN 'completed'
           ELSE 'running'
         END,
         updated_at = now()
     FROM (
       SELECT count(*) FILTER (WHERE status = 'done')::int AS done,
              count(*) FILTER (WHERE status = 'failed')::int AS failed,
              count(*)::int AS total
       FROM import_rows
       WHERE org_id = $1 AND import_id = $2
     ) counts
     WHERE i.org_id = $1 AND i.import_id = $2`,
    [orgId, importId],
  );
}

async function recordRow(
  client: Client,
  orgId: string,
  importId: string,
  rowNo: number,
  status: "done" | "failed",
  orderId: string | null,
  reason: string | null,
): Promise<void> {
  // A row already recorded (done or failed) is left as it is: this is what
  // makes a repeated delivery of the same message safe.
  await client.query(
    `INSERT INTO import_rows (org_id, import_id, row_no, status, order_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_id, import_id, row_no) DO NOTHING`,
    [orgId, importId, rowNo, status, orderId, reason],
  );
}

/** Process one CSV row inside the message's tenant transaction. */
async function processRow(client: Client, orgId: string, importId: string, row: ImportRow): Promise<void> {
  const rawOrderId = (row.fields[0] ?? "").trim().slice(0, 100) || null;
  const existing = await client.query(
    "SELECT 1 FROM import_rows WHERE org_id = $1 AND import_id = $2 AND row_no = $3",
    [orgId, importId, row.rowNo],
  );
  if (existing.rowCount) return;

  const checked = validateRow(row.fields);
  if (!checked.ok) {
    await recordRow(client, orgId, importId, row.rowNo, "failed", rawOrderId, checked.reason);
    return;
  }

  // A savepoint keeps a failed insert from aborting the whole message: the
  // PostgreSQL transaction would otherwise reject the next statement.
  const savepoint = `import_row_${row.rowNo}`;
  await client.query(`SAVEPOINT ${savepoint}`);
  try {
    const order = checked.row;
    await createOrder(client, orgId, {
      orderId: order.orderId,
      customerId: order.customerId,
      orderDate: order.orderDate,
      items: [{ productId: order.productId, quantity: order.quantity }],
    });
    await recordRow(client, orgId, importId, row.rowNo, "done", order.orderId, null);
    await client.query(`RELEASE SAVEPOINT ${savepoint}`);
  } catch (error) {
    await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    const code = postgresErrorCode(error);
    const permanent =
      error instanceof OrderValidationError ||
      (code !== undefined && (code.startsWith("22") || code.startsWith("23")));
    if (!permanent) {
      // Connection, lock or server problems can clear on a retry.
      throw error;
    }
    let reason: string;
    if (error instanceof OrderAlreadyExistsError) {
      reason = `Order ID ${checked.row.orderId} is already in use for this company. Choose a new order ID.`;
    } else if (error instanceof OrderValidationError) {
      reason = error.message;
    } else {
      // PostgreSQL data or constraint error (class 22 or 23).
      reason = `The sales database rejected this row (error ${code ?? "unknown"}). Check customer_id, product_id, order_date and quantity.`;
    }
    await recordRow(client, orgId, importId, row.rowNo, "failed", checked.row.orderId, reason);
    await client.query(`RELEASE SAVEPOINT ${savepoint}`);
  }
}

/** The tenant's current membership and role, read from D1 on every message. */
async function currentMembership(
  db: D1Database,
  orgId: string,
  userId: string,
): Promise<{ role: string } | undefined> {
  const row = await db
    .prepare("select role from member where user_id = ?1 and organization_id = ?2 limit 1")
    .bind(userId, orgId)
    .first<{ role: string }>();
  return row ?? undefined;
}

/** Build the tenant context for the database router from D1's tier record. */
async function consumerTenant(db: D1Database, orgId: string, userId: string, role: string): Promise<Tenant> {
  let tier: TenantTier = "shared";
  let dbBinding: string | undefined;
  try {
    const row = await db
      .prepare("select tier, db_binding from tenants where org_id = ?1 limit 1")
      .bind(orgId)
      .first<{ tier: string; db_binding: string }>();
    if (row?.tier === "enterprise") tier = "enterprise";
    if (row?.db_binding) dbBinding = row.db_binding;
  } catch {
    tier = "shared";
  }
  return { userId, orgId, role, tier, dbBinding };
}

/**
 * Stop an import whose user lost the right to import. Marking it refused makes
 * the remaining batches stop too, because each one checks the same import.
 */
async function refuseImport(env: ImportConsumerEnv, tenant: Tenant, message: OrderImportMessage, reason: string): Promise<void> {
  await forTenantEnv(env, tenant, async (client) => {
    await client.query(
      `UPDATE imports
       SET status = 'refused', reason = $4, updated_at = now()
       WHERE org_id = $1 AND import_id = $2 AND user_id = $3
         AND status IN ('queued', 'running')`,
      [tenant.orgId, message.importId, message.userId, reason],
    );
  });
}

/** Handle one message from the order-imports queue. */
async function processImportMessage(env: ImportConsumerEnv, rawBody: unknown): Promise<void> {
  const parsed = messageSchema.safeParse(rawBody);
  if (!parsed.success) {
    // A malformed message will never become valid, so do not retry it.
    console.error("Order import consumer: malformed message; acknowledged without changes");
    return;
  }
  const message = parsed.data;
  const logPrefix = `org:${message.orgId}: import ${message.importId} batch ${message.batchNo}`;

  // Authority at run time: the user may have been removed or demoted since the
  // tool call that started the import. Check D1 again before writing anything.
  const member = await currentMembership(env.DB, message.orgId, message.userId);
  const tenant = await consumerTenant(env.DB, message.orgId, message.userId, member?.role ?? "none");
  if (!member) {
    await refuseImport(env, tenant, message, "The user who started this import is no longer a member of this company.");
    console.warn(`${logPrefix}: user is no longer a member; import refused`);
    return;
  }
  if (!IMPORT_ROLES.has(member.role)) {
    await refuseImport(env, tenant, message, `The user's current role (${member.role}) is not allowed to import orders.`);
    console.warn(`${logPrefix}: user role is not allowed to import; import refused`);
    return;
  }

  // Billing at run time: a cancellation or downgrade after the import was
  // queued stops it at the next batch instead of finishing on a plan the
  // company no longer has. If the plan cannot be read, throw so the message
  // retries instead of guessing.
  const current = await readCompanyPlan(env, { orgId: message.orgId });
  if (!planStillCovers(message.plan, current.plan)) {
    const reason =
      `The company's plan changed from ${message.plan} to ${current.plan} while this import was queued, ` +
      "so the import stopped and no more rows will be imported.";
    await refuseImport(env, tenant, message, reason);
    console.warn(`${logPrefix}: plan changed; import refused`);
    return;
  }

  await forTenantEnv(env, tenant, async (client) => {
    // Lock the import row so batches for the same import take turns updating it.
    const found = await client.query<{ user_id: string; status: string; total_rows: number }>(
      `SELECT user_id, status, total_rows FROM imports
       WHERE org_id = $1 AND import_id = $2 FOR UPDATE`,
      [message.orgId, message.importId],
    );
    const record = found.rows[0];
    if (!record) {
      // Row-level security hides other companies' imports; nothing to write.
      console.warn(`${logPrefix}: import not found for this company; acknowledged without changes`);
      return;
    }
    if (record.user_id !== message.userId) {
      console.warn(`${logPrefix}: import belongs to another user; acknowledged without changes`);
      return;
    }
    // Refused, failed or finished imports accept no more rows.
    if (record.status !== "queued" && record.status !== "running") return;

    if (record.status === "queued") {
      await client.query(
        "UPDATE imports SET status = 'running', updated_at = now() WHERE org_id = $1 AND import_id = $2",
        [message.orgId, message.importId],
      );
    }

    for (const row of message.rows) {
      if (row.rowNo > record.total_rows) {
        console.warn(`${logPrefix}: row ${row.rowNo} is past the import's ${record.total_rows} rows; skipped`);
        continue;
      }
      await processRow(client, message.orgId, message.importId, row);
    }
    await finalizeImport(client, message.orgId, message.importId);
  });
}

/** Handle one message from the dead-letter queue: mark its rows failed. */
async function processDeadLetterMessage(env: ImportConsumerEnv, rawBody: unknown): Promise<void> {
  const parsed = messageSchema.safeParse(rawBody);
  if (!parsed.success) {
    console.error("Order import dead-letter consumer: malformed message; acknowledged without changes");
    return;
  }
  const message = parsed.data;
  const logPrefix = `org:${message.orgId}: import ${message.importId} batch ${message.batchNo}`;
  // No membership check is needed: this only records failures for rows of a
  // failed batch and writes no business data.
  const tenant = await consumerTenant(env.DB, message.orgId, message.userId, "none");

  await forTenantEnv(env, tenant, async (client) => {
    const found = await client.query<{ status: string; total_rows: number }>(
      "SELECT status, total_rows FROM imports WHERE org_id = $1 AND import_id = $2 FOR UPDATE",
      [message.orgId, message.importId],
    );
    const record = found.rows[0];
    if (!record || record.status === "refused" || record.status === "failed") return;
    if (record.status === "completed") return;

    for (const row of message.rows) {
      if (row.rowNo > record.total_rows) continue;
      const rawOrderId = (row.fields[0] ?? "").trim().slice(0, 100) || null;
      await recordRow(client, message.orgId, message.importId, row.rowNo, "failed", rawOrderId, DEAD_LETTER_REASON);
    }
    await finalizeImport(client, message.orgId, message.importId);
  });
  console.warn(`${logPrefix}: dead-letter message recorded as failed rows`);
}

/** Retry a message whose temporary failure may clear on the next delivery. */
function retryMessage(message: Message<unknown>, error: unknown, logPrefix: string): void {
  console.error(`${logPrefix}: temporary failure, message will retry`, errorCode(error));
  message.retry();
}

/**
 * Entry point for the Worker's queue() handler. Each message is acknowledged
 * or retried on its own, so one bad message does not replay good messages.
 */
export async function handleQueueBatch(
  batch: MessageBatch<OrderImportMessage>,
  env: ImportConsumerEnv,
): Promise<void> {
  // Queue names carry the environment prefix, so route by their suffix.
  const isDeadLetter = batch.queue.endsWith("-dlq");
  for (const message of batch.messages) {
    const body = message.body as unknown;
    const prefix =
      typeof body === "object" && body !== null && "orgId" in body && typeof body.orgId === "string"
        ? `org:${body.orgId}`
        : "org:unknown";
    try {
      if (isDeadLetter) {
        await processDeadLetterMessage(env, body);
      } else if (batch.queue.endsWith("-order-imports")) {
        await processImportMessage(env, body);
      } else {
        console.warn(`${prefix}: message from unknown queue; acknowledged without changes`);
      }
      // Explicit ack: no throw means the message is done, even when rows failed.
      message.ack();
    } catch (error) {
      retryMessage(message, error, prefix);
    }
  }
}
