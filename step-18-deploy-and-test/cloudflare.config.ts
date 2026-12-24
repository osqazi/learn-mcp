/**
 * Typed Cloudflare config for step 18 (the `cf` CLI reads this file).
 *
 * Two environments are chosen by mode:
 * - development: `cf dev` (default mode), `npm test` (mode "test"),
 *   `npm run deploy:dev`.
 * - production: `cf build` and `cf deploy` (default mode), `npm run deploy:prod`.
 *
 * Each environment has its own Worker, KV namespace, D1 database, Neon branch
 * (through Hyperdrive), queues, dead-letter queues and Workflow, so no data or
 * background work is shared between them.
 */
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

type Environment = {
  workerName: string;
  authUrl: string;
  kvNamespaceId: string;
  d1DatabaseName: string;
  d1DatabaseId: string;
  hyperdriveId: string;
  hyperdriveEnterpriseId: string;
  orderImportsQueue: string;
  eventsQueue: string;
  salesReportWorkflow: string;
};

const ENVIRONMENTS: Record<"development" | "production", Environment> = {
  development: {
    workerName: "learn-mcp-step-18-development",
    authUrl: "https://learn-mcp-step-18-development.osqazi.workers.dev",
    kvNamespaceId: "85665f88f3d74cb8aa3a251d0cfad064",
    d1DatabaseName: "learn-mcp-step-18-auth",
    d1DatabaseId: "3b2daf1f-f56a-4429-9d7b-47896b3a76c6",
    hyperdriveId: "d60bf4e2954e45c081dc5cc6fa3b0874",
    hyperdriveEnterpriseId: "e5acdc182dc8438fb5f251e1c43cbd1e",
    orderImportsQueue: "learn-mcp-step-18-development-order-imports",
    eventsQueue: "learn-mcp-step-18-development-events",
    salesReportWorkflow: "learn-mcp-step-18-development-sales-report",
  },
  production: {
    workerName: "learn-mcp-step-18",
    authUrl: "https://learn-mcp-step-18.osqazi.workers.dev",
    kvNamespaceId: "d8fe5b0ff60c4ff69bd7873f8dc5021a",
    d1DatabaseName: "learn-mcp-step-18-auth-production",
    d1DatabaseId: "898250bb-88e1-4897-a3b6-7365e9924a44",
    hyperdriveId: "a6612b987a1a43daaaab42225839a52e",
    hyperdriveEnterpriseId: "df56d6a0cc5a40b8ba99c17934d845a2",
    orderImportsQueue: "learn-mcp-step-18-order-imports",
    eventsQueue: "learn-mcp-step-18-events",
    salesReportWorkflow: "learn-mcp-step-18-sales-report",
  },
};

export default defineConfig(({ mode }) => {
  // Vitest evaluates the config with mode "test": use the development resources.
  const environment = mode === "production" ? ENVIRONMENTS.production : ENVIRONMENTS.development;
  const orderImportsDlq = `${environment.orderImportsQueue}-dlq`;
  const eventsDlq = `${environment.eventsQueue}-dlq`;

  const worker = defineWorker({
    name: environment.workerName,
    compatibilityDate: "2026-12-21",
    observability: {
      enabled: true,
      logs: { enabled: true, persist: true, invocationLogs: true },
      traces: { enabled: true, persist: true },
    },
    entrypoint,
    // Set this to false for production after a custom domain is attached, so
    // the server is reached only through that domain.
    workersDev: true,
    exports: {
      default: exports.worker(),
      UserState: exports.durableObject({ storage: "sqlite" }),
      GenerateSalesReport: exports.workflow({ name: environment.salesReportWorkflow }),
    },
    triggers: [
      triggers.queue({
        name: environment.orderImportsQueue,
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 5,
        deadLetterQueue: orderImportsDlq,
      }),
      triggers.queue({ name: orderImportsDlq }),
      triggers.queue({
        name: environment.eventsQueue,
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 5,
        deadLetterQueue: eventsDlq,
      }),
      triggers.queue({ name: eventsDlq }),
    ],
  });

  return {
    worker: {
      ...worker,
      // After the domain's zone is active in this Cloudflare account, add the
      // production hostname so `cf deploy --mode production` attaches it:
      //   domains: ["sales.your-domain.example"],
      env: {
        BETTER_AUTH_URL: bindings.text(environment.authUrl),
        BETTER_AUTH_SECRET: bindings.secret(),
        CONFIRMATION_STATE_KEY: bindings.secret(),
        KV: bindings.kv({ id: environment.kvNamespaceId }),
        DB: bindings.d1({ name: environment.d1DatabaseName, id: environment.d1DatabaseId }),
        AI: bindings.ai(),
        HYPERDRIVE: bindings.hyperdrive({ id: environment.hyperdriveId }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: environment.hyperdriveEnterpriseId }),
        USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
        ORDER_IMPORTS: bindings.queue({ name: environment.orderImportsQueue }),
        EVENTS_QUEUE: bindings.queue({ name: environment.eventsQueue }),
        REPORT_WORKFLOW: bindings.workflow({
          worker,
          exportName: "GenerateSalesReport",
          name: environment.salesReportWorkflow,
        }),
      },
    },
  };
});
