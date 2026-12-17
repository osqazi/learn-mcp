import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "../src/database";
import {
  answerBusinessQuestion,
  BUSINESS_QUESTIONS,
  compareBusinessDesigns,
  copyDemoSalesToOrg,
  describeSalesSchema,
} from "../src/sales-data";
import { requireLocalSetting } from "./database-url";
import { migrateDatabase } from "./migrate";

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
    const applied = await migrateDatabase(connectionString);
    assert.deepEqual(applied, [
      "0001_create_flat_sales.sql",
      "0002_first_normal_form.sql",
      "0003_second_normal_form.sql",
      "0004_third_normal_form.sql",
    ]);
    assert.deepEqual(await migrateDatabase(connectionString), []);

    const client = createDatabaseClient(connectionString);
    try {
      await client.connect();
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

      const atomicListRows = await client.query(
        "SELECT count(*)::int AS count FROM staging.order_product_list_items WHERE org_id = $1",
        ["org_demo"],
      );
      assert.equal(atomicListRows.rows[0]?.count, 9);

      const otherCompany = await answerBusinessQuestion(client, "org_other", "top_products", { limit: 10 });
      assert.deepEqual(otherCompany, []);

      await copyDemoSalesToOrg(client, "org_test");
      const copiedSales = await answerBusinessQuestion(client, "org_test", "best_customers", { limit: 10 });
      assert.equal(copiedSales.length, 8);
      assert.equal((await compareBusinessDesigns(client, "org_test", "monthly_revenue", { limit: 20 })).match, true);
      assert.deepEqual(await answerBusinessQuestion(client, "org_other", "best_customers", { limit: 10 }), []);

      await assert.rejects(
        client.query(
          `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
           VALUES ('org_demo', 'missing-order', 1, 'prod-tea', 1, 8.50)`,
        ),
        /foreign key/i,
      );
      console.log("Real PostgreSQL integration checks passed.");
    } finally {
      await client.end();
    }
  } finally {
    if (databaseCreated) {
      await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    }
    await admin.end().catch(() => undefined);
  }
}

main().catch((error: Error) => {
  console.error("PostgreSQL integration checks failed:", error.message);
  process.exitCode = 1;
});
