/**
 * Typed Cloudflare config for step 15 (the `cf` CLI reads this file).
 */
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const KV_NAMESPACE_ID = "d644f28124c04b0a8ef95d1e42e3b065";
const D1_DATABASE_ID = "fd70ab15-7c86-4c9c-ae3e-e02590cb4cc2";
const HYPERDRIVE_ID = "fd08023098414bbdaf50b6cc0e4a6dcc";
const HYPERDRIVE_ENTERPRISE_ID = "840c6ea18a4343659f7da391ab6bf521";

const worker = defineWorker({
  name: "learn-mcp-step-15",
  compatibilityDate: "2026-12-17",
  entrypoint,
  workersDev: true,
  exports: {
    default: exports.worker(),
    UserState: exports.durableObject({ storage: "sqlite" }),
    GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-15-sales-report" }),
  },
  triggers: [
    triggers.queue({
      name: "learn-mcp-step-15-order-imports",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-15-order-imports-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-15-order-imports-dlq" }),
    triggers.queue({
      name: "learn-mcp-step-15-events",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-15-events-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-15-events-dlq" }),
  ],
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-15.osqazi.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      KV: bindings.kv({ id: KV_NAMESPACE_ID }),
      DB: bindings.d1({ name: "learn-mcp-step-15-auth", id: D1_DATABASE_ID }),
      AI: bindings.ai(),
      HYPERDRIVE: bindings.hyperdrive({ id: HYPERDRIVE_ID }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: HYPERDRIVE_ENTERPRISE_ID }),
      USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
      ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-15-order-imports" }),
      EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-15-events" }),
      REPORT_WORKFLOW: bindings.workflow({ worker, exportName: "GenerateSalesReport", name: "learn-mcp-step-15-sales-report" }),
    },
  },
});