import { migrateDatabase } from "./migrate.js";
import { requireLocalSetting } from "./database-url.js";

interface Target {
  name: string;
  url: string;
}

async function main(): Promise<void> {
  const orgId = await requireLocalSetting("MIGRATION_ORG_ID");
  const targets: Target[] = [];

  const shared = process.env.DATABASE_URL;
  if (shared) targets.push({ name: "shared", url: shared });

  const enterprise = process.env.ENTERPRISE_DATABASE_URL;
  if (enterprise) targets.push({ name: "enterprise", url: enterprise });

  const extra = process.env.TENANT_DATABASE_URLS;
  if (extra) {
    for (const url of extra.split(",").map((s) => s.trim()).filter(Boolean)) {
      targets.push({ name: "tenant", url });
    }
  }

  // De-duplicate by URL.
  const seen = new Set<string>();
  const unique = targets.filter((t) => {
    if (seen.has(t.url)) return false;
    seen.add(t.url);
    return true;
  });

  if (unique.length === 0) {
    console.error("No database URLs found. Set DATABASE_URL (and optionally ENTERPRISE_DATABASE_URL).");
    process.exitCode = 1;
    return;
  }

  let failed = false;
  for (const target of unique) {
    try {
      const applied = await migrateDatabase(target.url, undefined, orgId);
      if (applied.length === 0) {
        console.log(`[${target.name}] Database is up to date; no migrations to apply.`);
      } else {
        for (const filename of applied) console.log(`[${target.name}] Applied ${filename}`);
      }
    } catch (error) {
      failed = true;
      const code =
        typeof error === "object" && error !== null && "code" in error && typeof (error as { code: unknown }).code === "string"
          ? (error as { code: string }).code
          : "unknown";
      console.error(`[${target.name}] Database migration failed`, code);
    }
  }

  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof (error as { code: unknown }).code === "string"
      ? (error as { code: string }).code
      : "unknown";
  console.error("Migration run failed", code);
  process.exitCode = 1;
});
