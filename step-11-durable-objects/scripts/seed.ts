import { pathToFileURL } from "node:url";
import { withDatabase } from "../src/database";
import { copyDemoSalesToOrg } from "../src/sales-data";
import { requireLocalSetting } from "./database-url";

async function main(): Promise<void> {
  const [connectionString, orgId] = await Promise.all([
    requireLocalSetting("DATABASE_URL"),
    requireLocalSetting("SEED_ORG_ID"),
  ]);
  await withDatabase(connectionString, (client) => copyDemoSalesToOrg(client, orgId));
  console.log("Copied the demo sales to the selected company. Existing rows were left in place.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "unknown";
    console.error("Could not copy demo sales", code);
    process.exitCode = 1;
  });
}
