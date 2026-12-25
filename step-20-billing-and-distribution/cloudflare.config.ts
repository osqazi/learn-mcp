/**
 * Typed Cloudflare config for step 20 (the `cf` CLI reads this file).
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

const ENVIRONMENTS: Record<"development" | "production" | "chatgpt", Environment> = {
  development: {
    workerName: "learn-mcp-step-20-development",
    authUrl: "https://learn-mcp-step-20-development.osqazi.workers.dev",
    kvNamespaceId: "eb08ec0d060c4f05b66c482187619244",
    d1DatabaseName: "learn-mcp-step-20-auth",
    d1DatabaseId: "faf732d6-132b-4f76-bd9b-5eab23d17201",
    hyperdriveId: "1bbf665379c04f619a2c6824d3e57798",
    hyperdriveEnterpriseId: "876258c9bb02441d8f8657b87bea1111",
    orderImportsQueue: "learn-mcp-step-20-development-order-imports",
    eventsQueue: "learn-mcp-step-20-development-events",
    salesReportWorkflow: "learn-mcp-step-20-development-sales-report",
  },
  production: {
    workerName: "learn-mcp-step-20",
    authUrl: "https://learn-mcp-step-20.osqazi.workers.dev",
    kvNamespaceId: "2d82487ee7ba4bb4bf2c1fce02438c5b",
    d1DatabaseName: "learn-mcp-step-20-auth-production",
    d1DatabaseId: "016983ca-4947-49c0-8881-a22cb499e791",
    hyperdriveId: "387ecf05b06f4743acc1e6cbf2ab8642",
    hyperdriveEnterpriseId: "4146840fe7594a1183063189987b6cfb",
    orderImportsQueue: "learn-mcp-step-20-order-imports",
    eventsQueue: "learn-mcp-step-20-events",
    salesReportWorkflow: "learn-mcp-step-20-sales-report",
  },
  chatgpt: {
    workerName: "learn-mcp-step-20-chatgpt",
    authUrl: "https://learn-mcp-step-20-chatgpt.osqazi.workers.dev",
    kvNamespaceId: "2d82487ee7ba4bb4bf2c1fce02438c5b",
    d1DatabaseName: "learn-mcp-step-20-auth-production",
    d1DatabaseId: "016983ca-4947-49c0-8881-a22cb499e791",
    hyperdriveId: "387ecf05b06f4743acc1e6cbf2ab8642",
    hyperdriveEnterpriseId: "876258c9bb02441d8f8657b87bea1111",
    orderImportsQueue: "learn-mcp-step-20-order-imports",
    eventsQueue: "learn-mcp-step-20-events",
    salesReportWorkflow: "learn-mcp-step-20-sales-report",
  },
};

export default defineConfig(({ mode }) => {
  // Vitest evaluates the config with mode "test": use the development resources.
  const environment =
    mode === "production"
      ? ENVIRONMENTS.production
      : mode === "chatgpt"
        ? ENVIRONMENTS.chatgpt
        : ENVIRONMENTS.development;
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
      CompanyUsage: exports.durableObject({ storage: "sqlite" }),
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
        STRIPE_SECRET_KEY: bindings.secret(),
        STRIPE_WEBHOOK_SECRET: bindings.secret(),
        LISTING_MODE: bindings.text(mode === "chatgpt" ? "chatgpt" : "full"),
        KV: bindings.kv({ id: environment.kvNamespaceId }),
        DB: bindings.d1({ name: environment.d1DatabaseName, id: environment.d1DatabaseId }),
        AI: bindings.ai(),
        HYPERDRIVE: bindings.hyperdrive({ id: environment.hyperdriveId }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: environment.hyperdriveEnterpriseId }),
        USER_STATE: bindings.durableObject({ worker, exportName: "UserState" }),
        COMPANY_USAGE: bindings.durableObject({ worker, exportName: "CompanyUsage" }),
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
