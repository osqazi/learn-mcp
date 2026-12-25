import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// These tests cover auth, tokens and statelessness, so they never reach the
// sales database. The plugin still refuses to start while the HYPERDRIVE binding
// has no local connection string, so give it a local placeholder unless the
// developer already exported the dev branch's string.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgresql://postgres:password@hyperdrive-placeholder.invalid:5432/postgres?sslmode=disable";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ??=
  "postgresql://postgres:password@hyperdrive-placeholder.invalid:5432/postgres?sslmode=disable";

// Unit tests and CI use the deterministic test embedder, so they need no network
// and no Cloudflare login. Remote bindings are turned off so the AI binding is
// never called for real during a test run.
process.env.AP_EMBEDDINGS = process.env.AP_EMBEDDINGS ?? "test";

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: true,
      remoteBindings: false,
    }),
  ],
});
