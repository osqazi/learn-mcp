# ARCHITECTURE.md — Stockroom Inventory

The server has a small number of boundaries. `scripts/check-architecture.sh` checks the rules marked **checked** by searching `src/` and `scripts/`. Rule 5 is checked by hand and by a test. If a change crosses a boundary, the check fails and names the rule, file and line.

Run `bash scripts/check-architecture.sh` before every commit, with `npm run typecheck` and `npm test`.

## Layers

- **`src/index.ts`** — the Worker entry. Routes `/mcp` (after sign-in), the Better Auth routes under `/api/auth`, the OAuth metadata, and the Stripe webhook at `/stripe/webhook`.
- **`src/server.ts`** — the MCP handler (`createMcpHandler`). Registers the core tools, resources and prompts, and resolves the tenant before every MCP call.
- **`src/auth.ts`, `src/auth.cli.ts`** — Better Auth on D1 (sign-in, companies, roles, OAuth). The CLI file is for local setup only.
- **`src/tenant.ts`** — the only place that resolves the company, user, role and tier. It reads them from the verified token and re-checks membership and role in D1 on every request. It also builds company-scoped keys, object names and envelopes.
- **`src/inventory-tools.ts`** — the tool definitions and handlers: Zod input and output schemas, annotations, widget links, plan checks, rate limits and confirmations. Tools never import `pg` or the database driver. They pass a company-scoped `Client` to the data modules.
- **`src/stock-data.ts`** — the SQL for products, suppliers, stock levels, stock movements, purchase orders and company settings. Every function receives a `Client` and runs inside the caller's tenant transaction.
- **`src/user-state.ts`** — the `UserState` Durable Object: per-user purchase-order drafts and the per-user write rate limit.
- **`src/company-usage.ts`** — the `CompanyUsage` Durable Object: the company's plan and monthly tool-call count.
- **`src/po-approval-workflow.ts`** — the `PoApproval` Workflow for purchase-order approval.
- **`src/billing.ts`, `src/imports.ts`** — Stripe checkout and webhook checks, and CSV parsing for bulk imports. They take a `Client` from the caller; they do not open transactions.
- **`src/confirm.ts`** — seals and checks the elicitation `requestState` with HMAC, bound to company, user, tool, arguments and expiry.
- **`src/cimd.ts`** — Client ID Metadata Document handling for OAuth clients.
- **`src/observability.ts`** — structured logs and traces.
- **`src/database.ts`** — the only file that imports `pg` as a runtime value, opens a transaction or sets the tenant. Other files import the `Client` type only.
- **`db/migrations/`** — Neon business schema with row-level security. **`migrations/`** — D1 auth schema.
- **`scripts/`** — migrations, seed, widget build and setup scripts. Scripts use `src/database.ts` and never import `pg` directly.

## Data stores

| Store | Holds | Reached through |
| --- | --- | --- |
| Neon Postgres | Products, suppliers, stock, purchase orders, settings, each row with `org_id` | `src/database.ts` (Hyperdrive), row-level security per transaction |
| D1 | Auth data only: users, companies, members, OAuth, tenants tier | `src/auth.ts`, `src/tenant.ts` |
| Workers KV | Per-company settings cache, keyed `org:<orgId>:...` | `tenantKey` in `src/tenant.ts` |
| Durable Objects | Per-user drafts and rate limits; per-company plan and usage | Names from `tenantUserObjectName` / `tenantObjectName` |
| Workflow | Purchase-order approval run | `PO_APPROVAL` binding, started by a tool |

## Rules

1. **checked — Only `src/database.ts` opens a transaction or sets the tenant.** `BEGIN`, `COMMIT`, `ROLLBACK` and `set_config('app.tenant_id', $1, true)` appear only in `withTenantTransaction`, which callers reach through `forTenant` or `forTenantEnv`. Every business query runs inside this transaction with a verified `orgId`. Data modules receive the `Client` and never start or end a transaction. The check allows `src/report-workflow.ts` as an exception copied from the earlier sales server; this step does not have that file.
2. **checked — Only `src/tenant.ts` builds `org:` keys and names.** `tenantKey` (KV keys), `tenantObjectName` (company-wide objects), `tenantUserObjectName` (per-user objects) and `tenantEnvelope` (background work) all start with `org:<orgId>`. No other file writes `org:` into a key or name. The check allows `src/import-consumer.ts` as an exception from the earlier server; this step does not have that file.
3. **checked — Worker secrets are read only where they belong.** Only `src/auth.ts` reads `env.BETTER_AUTH_SECRET`; only `src/confirm.ts` reads `env.CONFIRMATION_STATE_KEY` (with `BETTER_AUTH_SECRET` as a fallback when the confirmation key is not set). `src/auth.cli.ts` reads `process.env` for the local CLI only. No tool, data module or log reads a secret.
4. **checked — `pg` is a runtime import only in `src/database.ts`.** Other modules use `import type { Client } from "pg"` for types only. Tools never import `pg` or the database driver.
5. **by hand and by test — No company or user ID in any tool, resource or prompt input.** The company and user come only from the verified token (`resolveTenant` in `src/tenant.ts`). `test/tenant-isolation.test.ts` checks that no tool input schema has `orgId`, `userId`, `org_id` or `user_id`. The script cannot check this rule, so review schema changes by hand.
6. **checked — Scripts in `scripts/` never import `pg` directly.** They call `forTenant` or `withTenantTransaction` from `src/database.ts` (for example `scripts/seed.ts` and `scripts/migrate.ts`).

## What the check cannot catch

- Correct SQL or correct row-level security policies.
- Whether a query actually filters by `org_id` (row-level security enforces it at run time).
- Runtime behaviour: auth flows, tenant resolution, rate limits or plan gates.
- Rule 5 (tool schemas with a company or user ID), which needs a hand review and a test.
- Whether a rule itself is still right.

## Changing a rule

- Never change a rule and the code it governs in the same change.
- Keep this file and `scripts/check-architecture.sh` in step: each rule number, its wording and its exceptions.
- After a change, run `bash scripts/check-architecture.sh`, `npm run typecheck` and `npm test`.
