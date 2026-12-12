import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDatabaseClient, withTenantTransaction } from "../src/database";
import { requireLocalSetting } from "./database-url";

const MIGRATION_DIRECTORY = resolve(process.cwd(), "db", "migrations");
const MIGRATION_NAME = /^\d{4}_[a-z0-9_-]+\.sql$/;
const LOCK_NAME = "learn-mcp-step-08-migrations";

export async function migrateDatabase(connectionString: string, through?: string, tenantOrgId = "org_demo"): Promise<string[]> {
  const client = createDatabaseClient(connectionString);
  let connected = false;
  let locked = false;
  const appliedNow: string[] = [];

  try {
    await client.connect();
    connected = true;
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [LOCK_NAME]);
    locked = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const allFilenames = (await readdir(MIGRATION_DIRECTORY))
      .filter((filename) => filename.endsWith(".sql"))
      .sort();
    for (const filename of allFilenames) {
      if (!MIGRATION_NAME.test(filename)) {
        throw new Error(`Migration filename must use NNNN_description.sql: ${filename}`);
      }
    }
    const throughIndex = through ? allFilenames.indexOf(through) : allFilenames.length - 1;
    if (through && throughIndex < 0) throw new Error(`Unknown migration: ${through}`);

    for (const filename of allFilenames.slice(0, throughIndex + 1)) {

      const alreadyApplied = await client.query(
        "SELECT 1 FROM public.schema_migrations WHERE filename = $1",
        [filename],
      );
      if (alreadyApplied.rowCount) continue;

      const sql = await readFile(resolve(MIGRATION_DIRECTORY, filename), "utf8");
      await withTenantTransaction(client, { orgId: tenantOrgId }, async () => {
        await client.query(sql);
        await client.query(
          "INSERT INTO public.schema_migrations (filename) VALUES ($1)",
          [filename],
        );
      });
      appliedNow.push(filename);
    }
    return appliedNow;
  } finally {
    if (locked) {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [LOCK_NAME]).catch(() => undefined);
    }
    if (connected) {
      await client.end().catch(() => {
        console.error("Could not close migration client cleanly", "unknown");
      });
    }
  }
}

async function main(): Promise<void> {
  const [connectionString, tenantOrgId] = await Promise.all([
    requireLocalSetting("DATABASE_URL"),
    requireLocalSetting("MIGRATION_ORG_ID"),
  ]);
  const applied = await migrateDatabase(connectionString, process.argv[2], tenantOrgId);
  if (applied.length === 0) {
    console.log("Database is up to date; no migrations to apply.");
  } else {
    for (const filename of applied) console.log(`Applied ${filename}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "unknown";
    console.error("Database migration failed", code);
    process.exitCode = 1;
  });
}
