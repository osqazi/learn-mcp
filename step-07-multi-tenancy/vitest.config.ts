import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// These tests cover auth, tokens and statelessness, so they never reach the
// sales database. The plugin still refuses to start while the HYPERDRIVE binding
// has no local connection string, so give it a local placeholder unless the
// developer already exported the dev branch's string.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgresql://postgres:password@127.0.0.1:5432/postgres?sslmode=disable";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ??=
  "postgresql://postgres:password@127.0.0.1:5432/postgres?sslmode=disable";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
