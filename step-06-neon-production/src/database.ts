import { Client } from "pg";

export function createDatabaseClient(connectionString: string): Client {
  const client = new Client({ connectionString });
  // A Client emits `error` when its socket fails after connect. Always listen so
  // a dropped Neon connection is logged instead of becoming an unhandled event.
  client.on("error", (error: Error & { code?: string }) => {
    // Database error messages can include SQL values. Log only the code.
    console.error("Unexpected PostgreSQL client error", error.code ?? "unknown");
  });
  return client;
}

export type TenantContext = { orgId: string };

/** Apply the tenant only for this transaction, including owner-side scripts. */
export async function withTenantTransaction<T>(
  client: Client,
  ctx: TenantContext,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  if (!ctx.orgId) throw new Error("A verified company context is required.");
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Run one company-scoped callback in a transaction-local tenant context. */
export async function forTenant<T>(
  connectionString: string,
  ctx: TenantContext,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  if (!ctx.orgId) throw new Error("A verified company context is required.");
  const client = createDatabaseClient(connectionString);
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await withTenantTransaction(client, ctx, work);
  } finally {
    if (connected) await client.end().catch((error: Error & { code?: string }) => {
      console.error("Could not close PostgreSQL client cleanly", error.code ?? "unknown");
    });
  }
}

export async function withDatabase<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = createDatabaseClient(connectionString);
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await work(client);
  } finally {
    if (connected) {
      await client.end().catch(() => {
        console.error("Could not close PostgreSQL client cleanly", "unknown");
      });
    }
  }
}
