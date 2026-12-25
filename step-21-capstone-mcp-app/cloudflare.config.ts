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
  workflowName: string;
  authUrl: string;
  kvNamespaceId: string;
  d1DatabaseName: string;
  d1DatabaseId: string;
  hyperdriveId: string;
  hyperdriveEnterpriseId: string;
};

const ENVIRONMENTS: Record<"development" | "production" | "chatgpt", Environment> = {
  development: {
    workerName: "learn-mcp-step-21-development",
    workflowName: "learn-mcp-step-21-po-approval",
    authUrl: "https://learn-mcp-step-21-development.osqazi.workers.dev",
    kvNamespaceId: "eb08ec0d060c4f05b66c482187619244",
    d1DatabaseName: "learn-mcp-step-21-auth",
    d1DatabaseId: "01ab6599-2e3a-46ab-b7f3-81f0f8861be4",
    hyperdriveId: "7f8470b31b614a7facae260ca3f0d28d",
    hyperdriveEnterpriseId: "7f8470b31b614a7facae260ca3f0d28d",
  },
  production: {
    workerName: "learn-mcp-step-21",
    workflowName: "learn-mcp-step-21-po-approval-production",
    authUrl: "https://learn-mcp-step-21.osqazi.workers.dev",
    kvNamespaceId: "2d82487ee7ba4bb4bf2c1fce02438c5b",
    d1DatabaseName: "learn-mcp-step-21-auth-production",
    d1DatabaseId: "f0fd5743-c518-4800-b5fc-3dc0556b7302",
    hyperdriveId: "7f8470b31b614a7facae260ca3f0d28d",
    hyperdriveEnterpriseId: "7f8470b31b614a7facae260ca3f0d28d",
  },
  chatgpt: {
    workerName: "learn-mcp-step-21-chatgpt",
    workflowName: "learn-mcp-step-21-po-approval-chatgpt",
    authUrl: "https://learn-mcp-step-21-chatgpt.osqazi.workers.dev",
    kvNamespaceId: "2d82487ee7ba4bb4bf2c1fce02438c5b",
    d1DatabaseName: "learn-mcp-step-21-auth-production",
    d1DatabaseId: "016983ca-4947-49c0-8881-a22cb499e791",
    hyperdriveId: "387ecf05b06f4743acc1e6cbf2ab8642",
    hyperdriveEnterpriseId: "876258c9bb02441d8f8657b87bea1111",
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
      PoApproval: exports.workflow({ name: environment.workflowName }),
    },
    triggers: [],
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
        PO_APPROVAL: bindings.workflow({ worker, exportName: "PoApproval", name: environment.workflowName }),
      },
    },
  };
});
