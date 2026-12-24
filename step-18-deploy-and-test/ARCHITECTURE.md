# Architecture of learn-mcp-step-18

This server is a single Cloudflare Worker that serves MCP at `/mcp`. It stores auth data in D1 and business data in Neon, with row-level security per company. The rules below keep that boundary intact when coding agents make most of the changes.

## Rules

1. **Database transactions and tenant.** Only `src/database.ts` opens a transaction (`BEGIN`/`COMMIT`/`ROLLBACK`) or calls `set_config('app.tenant_id', ...)`. Every other module calls `forTenantEnv` / `forTenant` and never the driver.
2. **KV keys and Durable Object names.** Only `src/tenant.ts` builds the `org:<orgId>:...` strings (`tenantKey`, `tenantObjectName`, `tenantUserObjectName`). Other code calls these helpers.
3. **Secrets.** Only `src/auth.ts` reads `BETTER_AUTH_SECRET` and only `src/confirm.ts` reads `CONFIRMATION_STATE_KEY` from `env`. No other module reads either secret.
4. **Database driver.** Only `src/database.ts` imports `pg` as a runtime value (it uses `new Client`). Other `src/` files may import the type only (`import type { Client }`). `scripts/` may import `src/database` but never `pg` directly. Tools, resources and widgets never import the driver.
5. **No company or user id in tool inputs.** No tool input schema has an `orgId` or `userId` field. The company and user come only from the verified token.
6. **Folders.** `src/` holds the Worker code. `test/` holds tests. `scripts/` holds build and migration scripts. `evals/` holds eval prompts and results. No cross-folder imports except `test/` and `scripts/` importing from `src/`.

## What this check cannot catch

- Correctness of SQL or row-level security policies.
- Whether a query actually filters by `org_id`.
- Runtime behaviour, auth flows or tenant resolution logic.
- Changes to these rules themselves (review them by hand).
