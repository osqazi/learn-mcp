/**
 * Typed Cloudflare config for step 16 (the `cf` CLI reads this file).
 */
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const KV_NAMESPACE_ID = "779c09451e3246cda9e2a0266c5e281e";
const D1_DATABASE_ID = "fd70ab15-7c86-4c9c-ae3e-e02590cb4cc2";
const HYPERDRIVE_ID = "fd08023098414bbdaf50b6cc0e4a6dcc";
const HYPERDRIVE_ENTERPRISE_ID = "840c6ea18a4343659f7da391ab6bf521";

const worker = defineWorker({
  name: "learn-mcp-step-16",
  compatibilityDate: "2026-12-17",
  entrypoint,
  workersDev: true,
  exports: {
    default: exports.worker(),
    UserState: exports.durableObject({ storage: "sqlite" }),
    GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-16-sales-report" }),
  },
  triggers: [
    triggers.queue({
      name: "learn-mcp-step-16-order-imports",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-16-order-imports-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-16-order-imports-dlq" }),
    triggers.queue({
      name: "learn-mcp-step-16-events",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-16-events-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-16-events-dlq" }),
  ],
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-16.osqazi.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      CONFIRMATION_STATE_KEY: bindings.secret(),
      KV: bindings.kv({ id: KV_NAMESPACE_ID }),
      DB: bindings.d1({ name: "learn-mcp-step-16-auth", id: D1_DATABASE_ID }),
      AI: bindings.ai(),
      HYPERDRIVE: bindings.hyperdrive({ id: HYPERDRIVE_ID }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: HYPERDRIVE_ENTERPRISE_ID }),
      USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
      ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-16-order-imports" }),
      EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-16-events" }),
      REPORT_WORKFLOW: bindings.workflow({ worker, exportName: "GenerateSalesReport", name: "learn-mcp-step-16-sales-report" }),
    },
  },
});