/**
 * Typed Cloudflare config for step 11 (the `cf` CLI reads this file).
 *
 * Every resource here belongs to this step alone, so steps 1 to 10 keep
 * working while they are graded:
 *   - KV namespace  learn-mcp-step-11-notes
 *   - D1 database   learn-mcp-step-11-auth (auth data only)
 *   - Hyperdrive    a step-11 Neon branch, plus the enterprise database
 *   - UserState     this step's Durable Object class
 *
 * The IDs below are this step's own Cloudflare resources. They are not
 * secrets; the Hyperdrive config's password never appears in this file.
 */
import { bindings, defineConfig, defineWorker, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const KV_NAMESPACE_ID = "237404d1c578497890a0247b285905b0";
const D1_DATABASE_ID = "4499ad00-d187-4a76-aa75-5627f5c3ff26";
const HYPERDRIVE_ID = "b093f8743c7a41398d0b3743a7b85704";
const HYPERDRIVE_ENTERPRISE_ID = "6434eb510c33485f8bab590a5b82d313";

const worker = defineWorker({
  name: "learn-mcp-step-11",
  compatibilityDate: "2026-12-12",
  entrypoint,
  workersDev: true,
  exports: {
    default: exports.worker(),
    // The Durable Object class this Worker defines, one instance per signed-in
    // user. SQLite storage is Cloudflare's recommendation for new classes.
    UserState: exports.durableObject({ storage: "sqlite" }),
  },
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      // Public origin of this Worker: the OAuth issuer and the /mcp resource.
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-11.osqazi.workers.dev"),
      // Secret values are set with `cf workers secrets update`, never here.
      BETTER_AUTH_SECRET: bindings.secret(),
      KV: bindings.kv({ id: KV_NAMESPACE_ID }),
      DB: bindings.d1({ name: "learn-mcp-step-11-auth", id: D1_DATABASE_ID }),
      AI: bindings.ai(),
      // Shared-tier companies: the step-11 Neon branch. Query caching stays off.
      HYPERDRIVE: bindings.hyperdrive({ id: HYPERDRIVE_ID }),
      // Enterprise-tier companies: their own Neon database.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: HYPERDRIVE_ENTERPRISE_ID }),
      // Per-user state: the UserState class exported above.
      USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
    },
  },
});
