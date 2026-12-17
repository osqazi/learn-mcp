/**
 * Typed Cloudflare config for step 13 (the `cf` CLI reads this file).
 *
 * Every resource here belongs to this step alone, so steps 1 to 11 keep
 * working while they are graded:
 *   - KV namespace  learn-mcp-step-14-notes
 *   - D1 database   learn-mcp-step-14-auth (auth data only)
 *   - Hyperdrive    a step-13 Neon branch, plus the enterprise database
 *   - UserState     this step's Durable Object class
 *   - Queues        learn-mcp-step-14-order-imports (bulk order imports) and its
 *                   dead-letter queue learn-mcp-step-14-order-imports-dlq
 *
 * The IDs below are this step's own Cloudflare resources. They are not
 * secrets; the Hyperdrive config's password never appears in this file.
 */
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const KV_NAMESPACE_ID = "e9753cf341d54093be5972afd2209cce";
const D1_DATABASE_ID = "fd70ab15-7c86-4c9c-ae3e-e02590cb4cc2";
const HYPERDRIVE_ID = "fd08023098414bbdaf50b6cc0e4a6dcc";
const HYPERDRIVE_ENTERPRISE_ID = "840c6ea18a4343659f7da391ab6bf521";

const worker = defineWorker({
  name: "learn-mcp-step-14",
  compatibilityDate: "2026-12-17",
  entrypoint,
  workersDev: true,
      exports: {
    default: exports.worker(),
    // The Durable Object class this Worker defines, one instance per signed-in
    // user. SQLite storage is Cloudflare's recommendation for new classes.
    UserState: exports.durableObject({ storage: "sqlite" }),
    // The durable sales-report Workflow (step 13).
    GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-14-sales-report" }),
  },
  triggers: [
    // Consume import batches. A batch holds at most 10 messages (each message
    // is 50 CSV rows); whatever arrives first, 10 messages or 5 seconds,
    // delivers a batch. A failed message is retried up to 5 times, then moved
    // to the dead-letter queue so its rows cannot be lost.
    triggers.queue({
      name: "learn-mcp-step-14-order-imports",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-14-order-imports-dlq",
    }),
    // Consume the dead-letter queue: mark its rows failed so an import that
    // ran out of retries still finishes. Without a consumer, messages in a
    // dead-letter queue are deleted after 4 days.
    triggers.queue({ name: "learn-mcp-step-14-order-imports-dlq" }),
  ],
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      // Public origin of this Worker: the OAuth issuer and the /mcp resource.
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-14.osqazi.workers.dev"),
      // Secret values are set with `cf workers secrets update`, never here.
      BETTER_AUTH_SECRET: bindings.secret(),
      KV: bindings.kv({ id: KV_NAMESPACE_ID }),
      DB: bindings.d1({ name: "learn-mcp-step-14-auth", id: D1_DATABASE_ID }),
      AI: bindings.ai(),
      // Shared-tier companies: the step-13 Neon branch. Query caching stays off.
      HYPERDRIVE: bindings.hyperdrive({ id: HYPERDRIVE_ID }),
      // Enterprise-tier companies: their own Neon database.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: HYPERDRIVE_ENTERPRISE_ID }),
      // Per-user state: the UserState class exported above.
      USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
      // Producer for bulk order imports: tools send batch messages here.
      ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-14-order-imports" }),
      // Durable sales-report Workflow binding.
      REPORT_WORKFLOW: bindings.workflow({ worker, exportName: "GenerateSalesReport", name: "learn-mcp-step-14-sales-report" }),
    },
  },
});
