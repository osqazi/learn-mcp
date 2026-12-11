import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDatabaseClient, forTenant } from "../src/database";
import {
  answerBusinessQuestion,
  BUSINESS_QUESTIONS,
  compareBusinessDesigns,
  copyDemoSalesToOrg,
  BUSINESS_READ_SQL,
  createOrder,
  describeSalesSchema,
  getSalesSummary,
  listOrders,
} from "../src/sales-data";
import { requireLocalSetting } from "./database-url";
import { migrateDatabase } from "./migrate";

const BUSINESS_TABLES = [
  "staging.flat_sales", "staging.order_product_list_items", "staging.sales_1nf",
  "staging.orders_2nf", "staging.products_2nf", "staging.order_items_2nf",
  "public.customers", "public.categories", "public.products", "public.orders", "public.order_items",
] as const;

function assertTenantPredicates(queries: string[]): void {
  const missing = queries.some((query) => {
    const cleanSql = query.replace(/'(?:''|[^'])*'/gu, "''");
    let depth = 0;
    let topLevelWhere: number | undefined;
    let topLevelEnd = cleanSql.length;
    const token = /\(|\)|\bWHERE\b|\b(?:GROUP|ORDER|LIMIT|RETURNING)\b/giu;
    for (const match of cleanSql.matchAll(token)) {
      const keyword = match[0]!.toUpperCase();
      if (keyword === "(") depth += 1;
      else if (keyword === ")") depth -= 1;
      else if (depth === 0 && keyword === "WHERE") topLevelWhere = match.index! + match[0]!.length;
      else if (depth === 0 && topLevelWhere !== undefined) {
        topLevelEnd = match.index!;
        break;
      }
    }
    if (topLevelWhere === undefined) return true;
    return !/\b(?:[a-z_][a-z0-9_]*\.)?org_id\s*=\s*\$1\b/iu.test(cleanSql.slice(topLevelWhere, topLevelEnd));
  });
  assert.equal(missing, false, "A business read query is missing its top-level org_id = $1 predicate.");
}

async function foreignOrderInsertIsDenied(client: ReturnType<typeof createDatabaseClient>): Promise<boolean> {
  await client.query("SAVEPOINT tenant_matrix_write");
  let denied = false;
  try {
    await client.query(
      `INSERT INTO orders (org_id, order_id, customer_id, order_date)
       VALUES ('org_demo', 'matrix-cross-company', 'cust-noor', '2026-01-01')`,
    );
  } catch {
    denied = true;
  }
  await client.query("ROLLBACK TO SAVEPOINT tenant_matrix_write");
  await client.query("RELEASE SAVEPOINT tenant_matrix_write");
  return denied;
}

async function main(): Promise<void> {
  const adminUrl = await requireLocalSetting("TEST_DATABASE_ADMIN_URL");
  const databaseName = `learn_mcp_test_${randomUUID().replaceAll("-", "")}`;
  const admin = createDatabaseClient(adminUrl);
  let databaseCreated = false;

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;

    const testUrl = new URL(adminUrl);
    testUrl.pathname = `/${databaseName}`;
    const connectionString = testUrl.toString();
    const applied = await migrateDatabase(connectionString, undefined, "org_demo");
    assert.deepEqual(applied, [
      "0001_create_flat_sales.sql",
      "0002_first_normal_form.sql",
      "0003_second_normal_form.sql",
      "0004_third_normal_form.sql",
      "0005_tenant_row_security.sql",
    ]);
    assert.deepEqual(await migrateDatabase(connectionString, undefined, "org_demo"), []);

    const client = createDatabaseClient(connectionString);
    try {
      await client.connect();
      const role = await client.query("SELECT rolbypassrls FROM pg_roles WHERE rolname = 'stockroom_connector'");
      assert.equal(role.rows[0]?.rolbypassrls, false, "Connector role must not bypass row-level security.");
      const privileges = await client.query<{ violations: number }>(`
        SELECT
          (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm')
             AND has_table_privilege('stockroom_connector', c.oid, 'SELECT'))
          + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname IN ('public', 'staging')
               AND (p.prosecdef OR has_function_privilege('stockroom_connector', p.oid, 'EXECUTE')))
          + (SELECT count(*) FROM unnest($1::text[]) AS t(table_name)
             WHERE has_table_privilege('stockroom_connector', to_regclass(t.table_name), 'TRUNCATE'))
          + (SELECT count(*) FROM unnest($1::text[]) AS t(table_name)
             JOIN pg_class c ON c.oid = to_regclass(t.table_name)
             WHERE EXISTS (
               SELECT 1 FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
               WHERE acl.grantee = current_user::regrole::oid AND acl.privilege_type = 'TRUNCATE'
             ))
          + (SELECT count(*) FROM pg_namespace n
             WHERE n.nspname IN ('public', 'staging') AND has_schema_privilege('stockroom_connector', n.oid, 'CREATE')) AS violations
      `, [BUSINESS_TABLES]);
      assert.equal(privileges.rows[0]?.violations, 0, "Connector must have no unsafe function, view, TRUNCATE, or schema-create access.");
      const rlsState = await client.query<{ table_name: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT n.nspname || '.' || c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname || '.' || c.relname = ANY($1::text[])`,
        [BUSINESS_TABLES],
      );
      assert.equal(rlsState.rows.length, BUSINESS_TABLES.length);
      assert.ok(rlsState.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity), "Every business table must ENABLE and FORCE RLS.");
      const policies = await client.query<{ roles: string[]; qual: string; with_check: string }>(
        `SELECT roles, qual, with_check FROM pg_policies
         WHERE schemaname IN ('public', 'staging') AND policyname = 'tenant_isolation'`,
      );
      assert.equal(policies.rows.length, BUSINESS_TABLES.length);
      assert.ok(policies.rows.every((row) => row.roles.includes("public")
        && /current_setting\('app\.tenant_id'/u.test(row.qual)
        && /current_setting\('app\.tenant_id'/u.test(row.with_check)), "Policies must apply to every role with matching tenant checks.");
    } finally {
      await client.end();
    }

    const demoTopProducts = await forTenant(connectionString, { orgId: "org_demo" }, async (client) => {
      const topProducts = await answerBusinessQuestion(client, "org_demo", "top_products", { limit: 10 });
      assert.ok(topProducts.length > 0);
      assert.equal(typeof topProducts[0]?.product, "string");
      assert.equal(typeof topProducts[0]?.revenue, "string");

      const schema = await describeSalesSchema(client);
      assert.equal(schema.tables.length, 11);
      assert.ok(schema.tables.find((table) => table.table_name === "order_items")?.keys.some((key) => key.constraint_type === "FOREIGN KEY"));

      for (const question of BUSINESS_QUESTIONS) {
        const comparison = await compareBusinessDesigns(client, "org_demo", question, { limit: 20 });
        assert.equal(comparison.match, true, `${question} should agree for the demo rows`);
        if (question === "monthly_revenue") assert.equal(comparison.normalized.length, 12);
      }
      const otherCompany = await answerBusinessQuestion(client, "org_other", "top_products", { limit: 10 });
      assert.equal(otherCompany.length, 0);
      return topProducts;
    });
    assert.ok(demoTopProducts.length > 0);

    const owner = createDatabaseClient(connectionString);
    await owner.connect();
    try {
      await copyDemoSalesToOrg(owner, "org_test");
    } finally {
      await owner.end();
    }

    await forTenant(connectionString, { orgId: "org_test" }, async (client) => {
      await client.query("SET LOCAL ROLE stockroom_connector");
      for (const table of BUSINESS_TABLES) {
        const matrixRows = await client.query<{ own: number; foreign: number }>(
          `SELECT count(*) FILTER (WHERE org_id = $1)::int AS own,
                  count(*) FILTER (WHERE org_id <> $1)::int AS foreign
           FROM ${table}`,
          ["org_test"],
        );
        assert.ok((matrixRows.rows[0]?.own ?? 0) > 0, `The test company needs fixture rows in ${table}`);
        assert.equal(matrixRows.rows[0]?.foreign, 0, `A company query exposed rows from another tenant in ${table}`);
      }
      assert.equal(await foreignOrderInsertIsDenied(client), true, "A company must not insert an order for another tenant.");
      const copiedSales = await answerBusinessQuestion(client, "org_test", "best_customers", { limit: 10 });
      assert.equal(copiedSales.length, 8);
      assert.equal((await compareBusinessDesigns(client, "org_test", "monthly_revenue", { limit: 20 })).match, true);
      assert.equal((await answerBusinessQuestion(client, "org_other", "best_customers", { limit: 10 })).length, 0);

      await client.query("SAVEPOINT invalid_foreign_key");
      await assert.rejects(
        client.query(
          `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
           VALUES ('org_test', 'missing-order', 1, 'prod-tea', 1, 8.50)`,
        ),
        /foreign key/i,
      );
      await client.query("ROLLBACK TO SAVEPOINT invalid_foreign_key");
      await client.query("RELEASE SAVEPOINT invalid_foreign_key");
      assertTenantPredicates(BUSINESS_READ_SQL);
      const list = await listOrders(client, "org_test", { limit: 2 });
      assert.ok(list.orders.length > 0);
      assert.ok((await getSalesSummary(client, "org_test", "month", 5)).length > 0);
      const created = await createOrder(client, "org_test", {
        orderId: `matrix-${randomUUID()}`, customerId: "cust-noor", orderDate: "2026-01-01",
        items: [{ productId: "prod-tea", quantity: 2 }],
      });
      assert.equal(created.lineCount, 1);
      assert.ok(Number(created.orderTotal) > 0);
      const scoped = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM orders WHERE org_id = $1", ["org_test"]);
      const unscoped = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM orders");
      assert.equal(unscoped.rows[0]?.count, scoped.rows[0]?.count, "RLS should mask a query missing its org_id predicate.");
    });

    assertTenantPredicates(BUSINESS_READ_SQL);
    const unscopedVariant = BUSINESS_READ_SQL[0]!.replace(/WHERE\s+org_id\s*=\s*\$1/iu, "WHERE true");
    assert.throws(() => assertTenantPredicates([unscopedVariant]));

    // Plant the weak WITH CHECK policy in this throwaway database. The matrix's
    // cross-company insert assertion must detect it, then rollback restores it.
    const policyOwner = createDatabaseClient(connectionString);
    await policyOwner.connect();
    try {
      await policyOwner.query("BEGIN");
      let weakPolicyWasDetected = false;
      try {
        await policyOwner.query("ALTER POLICY tenant_isolation ON public.orders WITH CHECK (true)");
        await policyOwner.query("SELECT set_config('app.tenant_id', $1, true)", ["org_test"]);
        await policyOwner.query("SET LOCAL ROLE stockroom_connector");
        weakPolicyWasDetected = !(await foreignOrderInsertIsDenied(policyOwner));
      } finally {
        await policyOwner.query("ROLLBACK");
      }
      assert.equal(weakPolicyWasDetected, true, "The matrix must detect a policy whose WITH CHECK is true.");
    } finally {
      await policyOwner.end();
    }

    // A query outside forTenant inherits a stale company context and returns no
    // expected org_test page, which the data matrix's expected-results check catches.
    const stale = createDatabaseClient(connectionString);
    await stale.connect();
    try {
      await stale.query("SET ROLE stockroom_connector");
      const noTenant = await stale.query<{ count: number }>("SELECT count(*)::int AS count FROM orders");
      assert.equal(noTenant.rows[0]?.count, 0, "No tenant context must fail closed.");
      await stale.query("SELECT set_config('app.tenant_id', $1, false)", ["org_demo"]);
      const outsideHelperPage = await listOrders(stale, "org_test", { limit: 2 });
      assert.equal(outsideHelperPage.orders.length, 0, "A query that skips forTenant must fail the own-company result check.");
    } finally {
      await stale.end();
    }
    console.log("Real PostgreSQL integration checks passed.");
  } finally {
    if (databaseCreated) {
      await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    }
    await admin.end().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "unknown";
  console.error("PostgreSQL integration checks failed", code);
  process.exitCode = 1;
});
