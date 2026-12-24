/**
 * Typed Cloudflare config for step 19 (the `cf` CLI reads this file).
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
    workerName: "learn-mcp-step-19-development",
    authUrl: "https://learn-mcp-step-19-development.osqazi.workers.dev",
    kvNamespaceId: "4511cce166164064a7f82a9b57184c9b",
    d1DatabaseName: "learn-mcp-step-19-auth",
    d1DatabaseId: "94a7ee79-4eaf-4ff4-9c6f-2e3a4b23c965",
    hyperdriveId: "00fe5cb615e54a169d1e49880bbf7ea5",
    hyperdriveEnterpriseId: "ca3b5072605b4470bce9e0afe0b3819c",
    orderImportsQueue: "learn-mcp-step-19-development-order-imports",
    eventsQueue: "learn-mcp-step-19-development-events",
    salesReportWorkflow: "learn-mcp-step-19-development-sales-report",
  },
  production: {
    workerName: "learn-mcp-step-19",
    authUrl: "https://learn-mcp-step-19.osqazi.workers.dev",
    kvNamespaceId: "813c16a5461f4a96b372444c96275ec8",
    d1DatabaseName: "learn-mcp-step-19-auth-production",
    d1DatabaseId: "e532aa5e-8dc2-46a4-86c6-a20d6201566d",
    hyperdriveId: "51e457c93683486796059ab9324ba55e",
    hyperdriveEnterpriseId: "faaf46b7cbfe4944ae33cb97a8ae5edf",
    orderImportsQueue: "learn-mcp-step-19-order-imports",
    eventsQueue: "learn-mcp-step-19-events",
    salesReportWorkflow: "learn-mcp-step-19-sales-report",
  },
};

export default defineConfig(({ mode }) => {
  // Vitest evaluates the config with mode "test": use the development resources.
  const environment = mode === "production" ? ENVIRONMENTS.production : ENVIRONMENTS.development;
  const orderImportsDlq = `${environment.orderImportsQueue}-dlq`;
  const eventsDlq = `${environment.eventsQueue}-dlq`;

  const worker = defineWorker({
    name: environment.workerName,
    compatibilityDate: "2026-12-24",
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
