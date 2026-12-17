import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDatabaseClient } from "../src/database";
import { requireLocalSetting } from "./database-url";

const MIGRATION_DIRECTORY = resolve(process.cwd(), "db", "migrations");
const MIGRATION_NAME = /^\d{4}_[a-z0-9_-]+\.sql$/;
const LOCK_NAME = "learn-mcp-step-05-migrations";

export async function migrateDatabase(connectionString: string, through?: string): Promise<string[]> {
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
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO public.schema_migrations (filename) VALUES ($1)",
          [filename],
        );
        await client.query("COMMIT");
        appliedNow.push(filename);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    return appliedNow;
  } finally {
    if (locked) {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [LOCK_NAME]).catch(() => undefined);
    }
    if (connected) {
      await client.end().catch((error: Error) => {
        console.error("Could not close migration client cleanly", error.message);
      });
    }
  }
}

async function main(): Promise<void> {
  const connectionString = await requireLocalSetting("DATABASE_URL");
  const applied = await migrateDatabase(connectionString, process.argv[2]);
  if (applied.length === 0) {
    console.log("Database is up to date; no migrations to apply.");
  } else {
    for (const filename of applied) console.log(`Applied ${filename}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: Error) => {
    console.error("Database migration failed:", error.message);
    process.exitCode = 1;
  });
}
