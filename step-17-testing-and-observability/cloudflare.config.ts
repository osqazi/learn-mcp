/**
 * Typed Cloudflare config for step 17 (the `cf` CLI reads this file).
 */
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const KV_NAMESPACE_ID = "10f999b69ab14c638668dff8d9921af3";
const D1_DATABASE_ID = "5f2f9aa2-6290-42f6-ab2a-a8e18c5b5f6a";
const HYPERDRIVE_ID = "9cd2558e45ef4a89a19ef346cc089785";
const HYPERDRIVE_ENTERPRISE_ID = "0bcd29de72cd4c8ba18fbb0a38a932ab";

const worker = defineWorker({
  name: "learn-mcp-step-17",
  compatibilityDate: "2026-12-17",
  observability: {
    enabled: true,
    logs: { enabled: true, persist: true, invocationLogs: true },
    traces: { enabled: true, persist: true },
  },
  entrypoint,
  workersDev: true,
  exports: {
    default: exports.worker(),
    UserState: exports.durableObject({ storage: "sqlite" }),
    GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-17-sales-report" }),
  },
  triggers: [
    triggers.queue({
      name: "learn-mcp-step-17-order-imports",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-17-order-imports-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-17-order-imports-dlq" }),
    triggers.queue({
      name: "learn-mcp-step-17-events",
      maxBatchSize: 10,
      maxBatchTimeout: 5,
      maxRetries: 5,
      deadLetterQueue: "learn-mcp-step-17-events-dlq",
    }),
    triggers.queue({ name: "learn-mcp-step-17-events-dlq" }),
  ],
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-17.osqazi.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      CONFIRMATION_STATE_KEY: bindings.secret(),
      KV: bindings.kv({ id: KV_NAMESPACE_ID }),
      DB: bindings.d1({ name: "learn-mcp-step-17-auth", id: D1_DATABASE_ID }),
      AI: bindings.ai(),
      HYPERDRIVE: bindings.hyperdrive({ id: HYPERDRIVE_ID }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: HYPERDRIVE_ENTERPRISE_ID }),
      USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
      ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-17-order-imports" }),
      EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-17-events" }),
      REPORT_WORKFLOW: bindings.workflow({ worker, exportName: "GenerateSalesReport", name: "learn-mcp-step-17-sales-report" }),
    },
  },
});