import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The oracle script calls the real tools over MCP against the live Neon
// database. Read the connection strings from .dev.vars and point both
// Hyperdrive bindings at it for the local Workers runtime.
function devVar(name: string): string | undefined {
  try {
    const contents = readFileSync(resolve(process.cwd(), ".dev.vars"), "utf8");
    for (const rawLine of contents.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const sep = line.indexOf("=");
      if (sep < 1 || line.slice(0, sep).trim() !== name) continue;
      return line.slice(sep + 1).trim().replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    // fall through
  }
  return undefined;
}

const databaseUrl = process.env.ORACLE_DATABASE_URL ?? devVar("DATABASE_URL")
  ?? "postgresql://postgres:password@127.0.0.1:5432/postgres?sslmode=disable";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = databaseUrl;
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE = databaseUrl;
process.env.AP_EMBEDDINGS = process.env.AP_EMBEDDINGS ?? "test";

export default defineConfig({
  plugins: [cloudflareTest({ config: true, remoteBindings: false })],
  test: {
    include: ["verification/oracle.run.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
