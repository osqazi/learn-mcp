import type { Client } from "pg";
import type { PlanId } from "./billing";
import { withSpan } from "./observability";
import { forTenantEnv } from "./database";
import { tenantEnvelope, type Tenant, type TenantEnvelope } from "./tenant";

/** Queue names from cloudflare.config.ts. Each step uses its own names. */
export const ORDER_IMPORT_QUEUE_NAME = "learn-mcp-step-20-order-imports";
export const ORDER_IMPORT_DLQ_NAME = "learn-mcp-step-20-order-imports-dlq";

/** CSV header for order imports. Column order is fixed. */
export const IMPORT_COLUMNS = ["order_id", "customer_id", "order_date", "product_id", "quantity"] as const;

/** Size limits. The CSV travels through the model's context, so it stays small. */
export const MAX_IMPORT_CSV_CHARS = 200_000;
export const MAX_IMPORT_ROWS = 2_000;

/** Rows per queue message. One message stays far below the 128 KB queue limit. */
export const IMPORT_BATCH_SIZE = 50;

/** One CSV data row. The consumer validates the fields; the tool does not. */
export type ImportRow = {
  /** 1-based data row number, header excluded and blank lines not counted. */
  rowNo: number;
  fields: string[];
};

/** Queue message for one batch of rows, wrapped in the tenant envelope. */
export type OrderImportMessage = TenantEnvelope & {
  importId: string;
  /** 1-based batch number within the import. */
  batchNo: number;
  /**
   * The company's plan when the import started. The consumer stops the import
   * at its next batch when a later check finds a lower plan (a cancellation or
   * downgrade).
   */
  plan: PlanId;
  rows: ImportRow[];
};

export type StartedImport = {
  importId: string;
  totalRows: number;
  totalBatches: number;
  status: "queued";
};

/** The CSV text cannot be imported as sent. The message says what to fix. */
export class ImportCsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportCsvError";
  }
}

/** The import was recorded, but the queue did not accept every batch. */
export class ImportQueueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportQueueError";
  }
}

/** Split CSV text into records of fields (RFC 4180 quotes, LF or CRLF). */
function parseCsvRecords(input: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      record.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) {
    throw new ImportCsvError("The CSV has a quote that is never closed. Close every quoted field and try again.");
  }
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

function normalizeHeaderCell(cell: string): string {
  return cell.trim().toLowerCase();
}

/**
 * Check the CSV header and size limits, and return the data rows.
 * Rows keep their raw fields: the consumer checks each row's values.
 */
export function parseOrderCsv(text: string): ImportRow[] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (input.trim() === "") {
    throw new ImportCsvError(
      `The CSV is empty. The first line must be the header ${IMPORT_COLUMNS.join(",")}.`,
    );
  }
  if (input.length > MAX_IMPORT_CSV_CHARS) {
    throw new ImportCsvError(
      `The CSV is too large: ${input.length} characters, and the limit is ${MAX_IMPORT_CSV_CHARS}. Split it into smaller files and import them one at a time.`,
    );
  }

  const records = parseCsvRecords(input);
  const header = records[0] ?? [];
  const expected = IMPORT_COLUMNS.join(",");
  if (header.length !== IMPORT_COLUMNS.length || header.some((cell, index) => normalizeHeaderCell(cell) !== IMPORT_COLUMNS[index])) {
    throw new ImportCsvError(
      `The CSV header must be exactly: ${expected}. Found: ${header.map((cell) => cell.trim()).join(",") || "(empty)"}. Fix the first line and try again.`,
    );
  }

  const rows: ImportRow[] = [];
  for (const fields of records.slice(1)) {
    if (fields.every((value) => value.trim() === "")) continue;
    rows.push({ rowNo: rows.length + 1, fields });
  }
  if (rows.length === 0) {
    throw new ImportCsvError(`The CSV has the header but no data rows. Add at least one row after ${expected}.`);
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportCsvError(
      `The CSV has too many rows: ${rows.length}, and the limit is ${MAX_IMPORT_ROWS}. Split it into smaller files and import them one at a time.`,
    );
  }
  return rows;
}

/** Split rows into batches of at most IMPORT_BATCH_SIZE. */
export function batchImportRows(rows: ImportRow[]): ImportRow[][] {
  const batches: ImportRow[][] = [];
  for (let start = 0; start < rows.length; start += IMPORT_BATCH_SIZE) {
    batches.push(rows.slice(start, start + IMPORT_BATCH_SIZE));
  }
  return batches;
}

/**
 * Validate the CSV, record a new import for the tenant, then send one queue
 * message per batch of rows. Returns as soon as the messages are queued.
 */
export async function startOrderImport<
  E extends { ORDER_IMPORTS: Queue; HYPERDRIVE: Hyperdrive; HYPERDRIVE_ENTERPRISE?: Hyperdrive },
>(env: E, tenant: Tenant, csv: string, plan: PlanId): Promise<StartedImport> {
  const rows = parseOrderCsv(csv);
  const batches = batchImportRows(rows);
  const importId = crypto.randomUUID().replace(/-/g, "");
  const envelope = tenantEnvelope(tenant, crypto.randomUUID());

  await forTenantEnv(env, tenant, async (client) => {
    await client.query(
      `INSERT INTO imports (org_id, import_id, user_id, status, total_rows, total_batches)
       VALUES ($1, $2, $3, 'queued', $4, $5)`,
      [tenant.orgId, importId, tenant.userId, rows.length, batches.length],
    );
  });

  try {
    for (const [index, batch] of batches.entries()) {
      const message: OrderImportMessage = {
        ...envelope,
        importId,
        batchNo: index + 1,
        plan,
        rows: batch,
      };
      // One message holds the whole batch of rows.
      await withSpan("queue.send", { queue: "learn-mcp-step-20-order-imports", batchNo: index + 1 }, () =>
        env.ORDER_IMPORTS.sendBatch([{ body: message }]),
      );
    }
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "unknown";
    console.error("Order import queue send failed", code);
    await forTenantEnv(env, tenant, async (client) => {
      await client.query(
        `UPDATE imports SET status = 'failed', reason = $3, updated_at = now()
         WHERE org_id = $1 AND import_id = $2`,
        [tenant.orgId, importId, "The queue did not accept the import batches. Start the import again."],
      );
    }).catch(() => undefined);
    throw new ImportQueueError(
      "The import could not be queued, so it was marked failed and no rows will be imported. Try again in a moment.",
    );
  }

  return { importId, totalRows: rows.length, totalBatches: batches.length, status: "queued" };
}

/** Status values stored in imports.status. */
export type ImportStatusValue = "queued" | "running" | "completed" | "refused" | "failed";

/** One failed row shown to the model. */
export type ImportFailure = { rowNo: number; orderId: string | null; reason: string };

/** Small status report for one import. */
export type ImportStatusResult = {
  importId: string;
  status: ImportStatusValue;
  finished: boolean;
  totalRows: number;
  rowsDone: number;
  rowsFailed: number;
  rowsPending: number;
  reason: string | null;
  failures: ImportFailure[];
  failuresOmitted: number;
  failureSummary: Array<{ reason: string; rows: number }>;
};

/** At most this many failed rows are listed in full. */
export const MAX_FAILURE_DETAILS = 10;
/** At most this many reason groups are returned when failures are summarized. */
export const MAX_FAILURE_GROUPS = 5;

/**
 * Fold a failure reason into a short group label, so many rows that failed
 * for the same reason become one summary line. Values that differ per row
 * (IDs, quoted values, database codes) are replaced.
 */
export function failureReasonGroup(reason: string): string {
  return reason
    .replace(/"[^"]*"/gu, "\"…\"")
    .replace(/quantity .*? is not a whole number/u, "quantity is not a whole number")
    .replace(/Order ID .*? is already in use/u, "Order ID is already in use")
    .replace(/\(error [^)]+\)/u, "(database rejected the row)")
    .trim();
}

/**
 * Read one import belonging to this user in this company.
 * Row-level security scopes the tenant; the user_id filter keeps each user's
 * imports private inside a shared company database.
 */
export async function getImportStatus(
  client: Client,
  orgId: string,
  userId: string,
  importId: string,
): Promise<ImportStatusResult | null> {
  const found = await client.query<{
    status: ImportStatusValue;
    total_rows: number;
    rows_done: number;
    rows_failed: number;
    reason: string | null;
  }>(
    `SELECT status, total_rows, rows_done, rows_failed, reason
     FROM imports
     WHERE org_id = $1 AND import_id = $2 AND user_id = $3`,
    [orgId, importId, userId],
  );
  const row = found.rows[0];
  if (!row) return null;

  const failed = await client.query<{ row_no: number; order_id: string | null; reason: string | null }>(
    `SELECT row_no, order_id, reason
     FROM import_rows
     WHERE org_id = $1 AND import_id = $2 AND status = 'failed'
     ORDER BY row_no`,
    [orgId, importId],
  );

  const allFailures = failed.rows.map((item) => ({
    rowNo: Number(item.row_no),
    orderId: item.order_id,
    reason: (item.reason ?? "Row failed.").slice(0, 200),
  }));

  // Summarize by reason when there are many failed rows.
  const groups = new Map<string, number>();
  for (const item of allFailures) {
    const key = failureReasonGroup(item.reason);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const failureSummary = [...groups.entries()]
    .map(([reason, rows]) => ({ reason, rows }))
    .sort((a, b) => b.rows - a.rows || a.reason.localeCompare(b.reason))
    .slice(0, MAX_FAILURE_GROUPS);

  const rowsFailed = Number(row.rows_failed);
  const rowsDone = Number(row.rows_done);
  const totalRows = Number(row.total_rows);
  const finished = row.status === "completed" || row.status === "refused" || row.status === "failed";

  return {
    importId,
    status: row.status,
    finished,
    totalRows,
    rowsDone,
    rowsFailed,
    rowsPending: Math.max(0, totalRows - rowsDone - rowsFailed),
    reason: row.reason,
    failures: allFailures.slice(0, MAX_FAILURE_DETAILS),
    failuresOmitted: Math.max(0, allFailures.length - MAX_FAILURE_DETAILS),
    // The grouped summary is only useful when rows were left out, or when a
    // few rows share a reason.
    failureSummary: allFailures.length > MAX_FAILURE_DETAILS || allFailures.length > 1 ? failureSummary : [],
  };
}
