# Tenancy decision record

This record compares the three ways to keep many companies' data apart, makes the decision for Stockroom, and lists every place this server touches company data with the plan for how each gets the tenant context. It is written before any code change (step 7, prompt 2).

## Sources

- Neon: [Multitenancy with Neon](https://neon.com/docs/guides/multitenancy) (shared schema vs schema per user vs database/project per user).
- Book: [19.7 Shared tables, or a database per company?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/), [19.9 One company per transaction](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/one-company-per-transaction/), [19.10 What can still leak when the rows are safe?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/where-the-guarantee-stops/), [19.11 Each company's own rules and data](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/each-companys-own-rules-and-data/), [18.12 What can still leak after the token is checked?](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/what-else-carries-the-company/).
- Repo: `db/migrations/0005_tenant_row_security.sql`, `src/database.ts`, `src/tenant.ts`, `src/server.ts`, `src/auth.ts`.

## The three models

| | 1. Shared tables + row-level security (pool) | 2. Schema per tenant (bridge) | 3. Database / Neon project per tenant (silo) |
| --- | --- | --- | --- |
| What it is | One set of tables; every row carries `org_id`; isolation by Postgres row-level security | One named schema per company inside one database; isolation by which schema the connection uses | A separate database, or separate Neon project, per company; isolation by which database the connection opens |
| What keeps companies apart | Row-level security on every row, forced on every table | The connection's `search_path` / schema setting | The database the connection opens |
| Forgotten filter in code | Still sees only the current company's rows (RLS) | Reads whichever schema the connection is set to | Reads whichever database the connection opened |
| Cost per extra company | A few rows in shared tables | A set of tables in one database | A database, often with its own compute |
| Migrations | Run once | Run once per schema (N times) | Run once per database (N times) |
| Noisy neighbour | One company's heavy queries slow the others; handled with per-company limits and, if needed, a dedicated tier | Same shared compute, similar risk | Compute is per database/project, so a spike in one does not affect others; inactive projects scale to zero |
| Backups | One backup for everyone; a company's export must run as the reader role with that company set, so policies decide what leaves | Per-schema export possible, but harder to target | Per-database/project backup and point-in-time recovery independently, without affecting the rest of the fleet |
| Compliance | Data sits in one region with everyone else's; regional data residency needs a separate deployment | Same as shared, plus schema sprawl | Each Neon project can be placed in a chosen region, so a company's data can live where its contract requires |

## Comparison on the six points

- **Isolation.** Shared tables rely on RLS being correct on every table and every role; a missed policy or a bypassing role leaks. Schema per tenant depends on the connection being pointed at the right schema every time. Database per tenant depends on the connection opening the right database; the database itself is the wall. Database per tenant gives the strongest isolation; shared tables give the weakest but still strong when RLS is forced and the connector role cannot bypass it.
- **Cost.** Shared tables cost least: one database, one compute, rows are cheap. Schema per tenant costs about the same as shared (one database) but the catalog grows with every schema. Database per tenant costs most per company because each gets its own compute, but Neon scale-to-zero keeps inactive projects nearly free, and empty projects are virtually free.
- **Migrations.** Shared tables: one migration run once. Schema per tenant: the same migration run once per schema (N runs, and the catalog grows). Database per tenant: the same migration run once per database (N runs), which is why a script that applies every pending migration to all tenant databases in one run is required (see prompt 4).
- **Noisy neighbours.** Shared tables share compute, so one company's large import can slow everyone; the first fix is per-company limits, then moving that company to a dedicated tier. Schema per tenant has the same shared-compute problem. Database per tenant isolates compute per company, so a spike in one does not affect others.
- **Backups.** Shared tables need one backup for all, and a company's export must run through the policies (reader role, company set), never as a superuser. Schema per tenant makes per-company export harder to target. Database per tenant gives independent per-company backups and point-in-time recovery.
- **Compliance.** Shared tables keep all data in one region. Schema per tenant is the same. Database per tenant allows per-company region placement and independent retention, which is what an enterprise contract that requires data in one country needs.

## Neon-specific notes

- Neon recommends a project per user/company, not a branch per customer: a project is the logical equivalent of an instance, with its own compute and endpoint, and branches are for dev/test.
- Schema per tenant is generally not recommended on Neon unless the team is already experienced with it: it does not reduce operational complexity or cost compared with many databases, adds risk, and limits instant point-in-time recovery.
- Shared schema is a common starting point and a good one, but Neon recommends moving to project per user as requirements grow.
- Neon allows up to 500 databases per branch, so schema-per-user or project-per-user is needed beyond that.
- The connector role must not have `BYPASSRLS` (checked by the tests), and Hyperdrive query caching must be off for company data, because the cache keys on SQL text and parameters, not on the `set_config` that came before it.

## Decision

- **Most companies (small distributors on the shared plan): shared tables with row-level security.** One database, one migration run once, lowest cost, and the database itself blocks a query that forgets its filter. This is the default for every new company.
- **Enterprise tier (the large retailer that insists on its own database and sign-in): a dedicated Neon database (its own project), reached through its own Hyperdrive config, with the same numbered migrations applied.** Chosen for compliance (data in its own region, its own backup and recovery) and for isolation from noisy neighbours. The same code path serves both tiers; tools never know which tier a company is on.
- **Schema per tenant is not used.** It sits between the two models on cost and isolation but keeps the shared-compute downside and the N-migration downside, and Neon does not recommend it.
- **A separate deployment per customer is not used.** It would multiply deploys and costs; one deployment serves all companies, and the company comes from the verified token, never from which deployment answered.
- Every company starts in shared tables. A company moves to its own database only for a reason that can be written down: a contract requiring data in one country, a size that would slow others, or its own backup schedule. This matches Stockroom's ask: many small distributors on a shared plan and one large retailer on a dedicated database.

## What row-level security does not cover

Row-level security decides which rows a query sees. The following happen outside it and each needs its own rule (from 19.10). The server must keep these in mind when the code is written:

1. Keys must include `org_id`, so a unique or foreign-key check can only collide inside one company, not across companies.
2. "Not found" replies must be identical whether the row exists for another company or nowhere, so no message reveals that another company has it. Counts must run inside the company's transaction.
3. The connector and loader use roles that cannot skip policies (no `BYPASSRLS`, no superuser, no `SECURITY DEFINER` functions that skip them; views must be `security_invoker`; no `TRUNCATE` right).
4. Exports and backups run as the reader role with that one company set, so policies decide what leaves.
5. Trusted code writes every SQL statement; the model never sends SQL; every value, the company first, is a parameter, never pasted into the text.
6. Logs and traces hold the company id, the tool, the outcome and the time, never rows, SQL or connection strings.
7. Timing is accepted at this size; larger systems add fixed delays.

Row-level security trusts the setting `app.tenant_id`. The real boundary is three things together: the token check that decides the company, the one place in code that sets it from the request context (`forTenant`), and who holds the reader role's password. No database rule can do this part.

## Company-data touchpoints and planned tenant context

The tenant context is `{ orgId, userId, role, tier }`, resolved once per request by the tenant module from the verified token, with membership and role re-checked against D1 on every request (prompt 3). `tier` is added when the tenants table exists (prompt 4). The company comes only from the verified token; no tool, resource or prompt accepts a company or user ID as input.

### Tools (all in `src/server.ts`)

- `describe_schema` — reads table metadata only, no company rows. Runs in `forTenant(..., tenant)` so the transaction is still company-scoped; no `org_id` filter needed because it returns schema, not data.
- `list_orders`, `get_sales_summary`, `answer_business_question`, `compare_designs`, `create_order` — read or write company rows. Each calls `forTenant(env.HYPERDRIVE.connectionString, tenant, ...)` and passes `tenant.orgId` into the sales-data function, which filters by `org_id` and sets `app.tenant_id` for the transaction. After prompt 4, the database client comes from the tenant router instead of `env.HYPERDRIVE` directly, so the same tool code serves shared and dedicated tiers.
- `list_company_members` — reads the D1 auth tables for `tenant.orgId`; admin-only; checks `tenant.role`.
- `whoami` — returns `tenant.userId`, `tenant.orgId`, `tenant.role`, `tenant.email`. These come from the resolved tenant, not from tool input.

All tool inputs are validated with Zod and contain no `org_id` or `user_id` field.

### Resources

- None are registered in this step's server (resources were part of step 3 and are not carried here). If a resource is added later (for example in step 9 widgets), it must be registered per request inside `createServer` with the resolved tenant, and its URI must carry the company prefix (`org:<orgId>:...`). A resource that reads company data runs inside `forTenant` with `tenant.orgId`.

### Prompts

- None are registered in this step's server. If a prompt is added later, it is built per request from the resolved tenant and never takes a company ID as an argument.

### Workers KV (planned, prompts 5 and later)

- No KV usage exists in this step yet. Per-company settings will be cached under `tenantKey(ctx, "settings")` = `org:<orgId>:settings`, so two companies can never share an entry. The cache is cleared on update. Any list or read result that depends on the caller is returned with `cacheScope: "private"`.

### Logs

- `src/server.ts` `databaseError` logs only the error code, never the message or values, because PostgreSQL error messages can include row values.
- `src/database.ts` logs only `error.code` for client errors and close failures.
- `src/tenant.ts` and `src/auth.ts` log only generic failure labels ("personal org bootstrap failed", "active org resolution failed"), never claims, tokens or rows.
- Per 18.12 rule 6, every tool-call log line must name the company, the user and the app, plus the tool, outcome and duration, and never the token, inputs or result. Refused calls before the token is checked write no line because there is no company to name.

### Durable Objects, queues, workflows, tasks, events (planned, steps 11-15)

- Not used in this step. When added, object names use `tenantObjectName(ctx)` (company, or company+user), and every message, run, task and event carries the `TenantEnvelope` `{ orgId, userId, requestId }` and re-checks membership and role before any consequential action.

### Auth data (D1)

- `resolveTenant` reads `member` by `user_id` and `organization_id` on every request. `list_company_members` reads `member` and `user` for `tenant.orgId`. Company creation and personal-org bootstrap happen in `src/auth.ts` and write `organization` and `member` rows. These are company-scoped by construction because the company comes from the token or from a just-created personal org.

## Invite acceptance (planned, prompt 5)

- The server sends no email. An invitation is accepted only by a signed-in user whose verified email matches the invitation, and only that user lands in the company with the invited role. This limit is written here so it is not lost.

## Tenant router (prompt 4)

- `src/database.ts` now exposes `tenantHyperdriveBinding`, `tenantConnectionString` and `forTenantEnv`. Tools call `forTenantEnv(env, tenant, ...)` and never read `env.HYPERDRIVE` directly or check `tenant.tier`.
- Binding choice: `tenant.dbBinding` if present (from the `tenants` table), else `HYPERDRIVE_ENTERPRISE` for enterprise tier, else `HYPERDRIVE`.
- Shared-tier companies run on the step-07 Neon branch through the shared Hyperdrive binding, with `app.tenant_id` set per transaction as in step 6.
- Enterprise-tier companies run on their own Neon database through `HYPERDRIVE_ENTERPRISE`.
- The same numbered migrations in `db/migrations/` are applied to every tenant database. `npm run db:migrate:all` runs them across `DATABASE_URL` (shared) plus `ENTERPRISE_DATABASE_URL` and any URLs in `TENANT_DATABASE_URLS`.
- The `tenants` table (D1) records `org_id`, `tier` and `db_binding`. `resolveTenant` reads both `tier` and `db_binding` from it.

## Dedicated enterprise database (manual steps)

The dedicated Neon database and its Hyperdrive config cannot be created by the agent (they need a database password and a Neon database). To finish:

1. Create the dedicated Neon database (a separate database or project) and a connector role `stockroom_connector` without `BYPASSRLS`.
2. Fill in `hyperdrive-enterprise.json`: replace `REPLACE_WITH_NEON_HOST`, `REPLACE_WITH_DATABASE_NAME`, `REPLACE_WITH_CONNECTOR_ROLE` and `PASTE-PASSWORD-HERE`.
3. Run `npx cf hyperdrive create --body "$(cat hyperdrive-enterprise.json)"` (Git Bash) or `npx cf hyperdrive create --body (Get-Content hyperdrive-enterprise.json -Raw)` (PowerShell) and give the returned id.
4. Replace `REPLACE_WITH_ENTERPRISE_HYPERDRIVE_ID` in `wrangler.jsonc` with that id, then delete `hyperdrive-enterprise.json`.
5. Set `ENTERPRISE_DATABASE_URL` in your shell and run `npm run db:migrate:all` to apply the same migrations to the dedicated database.
6. Insert a row into the `tenants` table for the enterprise company: `tier = 'enterprise'`, `db_binding = 'HYPERDRIVE_ENTERPRISE'`.

## Company settings, members and invitations (prompt 5)

- `list_my_companies` reads the user's memberships from D1 and tells them to reconnect to work in another company; no tool changes the company a token speaks for.
- `get_company_settings` and `update_company_settings` (admin only) store currency, fiscal year start and sales threshold in `staging.company_settings` (Neon, RLS) and cache the result in KV under `tenantKey(ctx, "settings")`; the cache is cleared on update.
- `invite_member` and `remove_member` are admin only and write through D1 (Better Auth's organization tables) inside the tenant context, after checking `tenant.role` themselves. `remove_member` deletes the membership row, so the removed person loses access on their next call even with a still-valid token.
- Invitation acceptance: the server sends no email. An invitation is accepted only by a signed-in user whose verified email matches the invitation, on the `/accept-invitation` page, through Better Auth's `organization/accept-invitation` endpoint.

## Per-company SSO (prompt 7)

- Plugin: `@better-auth/sso` added in `src/auth.ts` with `organizationProvisioning.defaultRole = "member"`. The `sso_provider` table (migration `0002_sso_provider.sql`) stores each provider and its `organization_id`, so a provider is bound to one company.
- Linking: an organization admin signs in and calls `POST /api/auth/sso/register` with `providerId`, `issuer`, `domain`, `oidcConfig` (clientId, clientSecret, discoveryEndpoint, ...) and `organizationId` set to that company. Better Auth then creates (or reuses) the user on SSO sign-in and adds them to that organization with the member role if they are not already a member.
- Staff entry point: sign in through the registered provider (domain or provider id). They land in the linked company with the member role; `customAccessTokenClaims` still mints that company into the access token, and `resolveTenant` re-checks membership and role on every request.
- Demo link created: organization `org_demo_sso` ("Acme (SSO demo)") is linked to provider id `acme-oidc` using the public test IdP `https://mockidp.dev` (client id `mock-client`). Staff whose email domain matches `example.com` can sign in through it and are added as members.
- Difference from step 4: step 4 keeps SSO optional and identity-only — it proves who the person is, but the server still decides company and role, and no provider is bound to an organization or auto-provisions membership. Here the provider is bound to one organization, so sign-in lands in that company automatically with the member role. In both cases SSO never replaces the server's role checks.
- Two companies: an SSO provider adds the user to its own organization only; it does not remove or change other memberships. If the user already belongs to another company, both memberships stay. A token still speaks for one company, so to work in the other they reconnect and pick it (see `list_my_companies`); SSO does not merge companies or switch the active one.

## Test results

- Cross-tenant suite: `test/tenancy/cross-tenant.test.ts` (14 tests), run with `npm test`.
- Companies under test: `org-a` (shared tier, admin `user-a`) and `org-b` (enterprise tier, admin `user-b`).
- Results: resolveTenant refuses cross-company access (A→B and B→A); switching to a company the user does not belong to returns 403; KV keys are company-scoped; whoami and list_my_companies stay on the token's company; list_company_members and get_company_settings do not expose the other company; DB-backed sales tools fail closed without exposing the other company's data; access is refused after membership removal; resources/prompts list calls succeed without leaking.
- All 40 tests in the suite pass (`npm test`).
