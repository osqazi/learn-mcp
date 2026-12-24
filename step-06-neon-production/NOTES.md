Live MCP endpoint: https://learn-mcp-step-06.osqazi.workers.dev/mcp

## Deployment (production branch)

- Worker `learn-mcp-step-06` deployed 2026-12-10, with its own D1 database `learn-mcp-step-06-auth` (`e04a43d9-c908-46f2-abca-017b8e156b2a`) for sign-in data only.
- Neon branch `step-06` (`ep-silent-hill-be0akitk`, us-east-2). Migrations 0001 to 0005 applied on 2026-12-10; 0001 to 0004 seed the demo rows under `org_demo`.
- All 11 business tables have `ENABLE` and `FORCE ROW LEVEL SECURITY`, each with one `tenant_isolation` policy whose `USING` and `WITH CHECK` both compare `org_id` with `current_setting('app.tenant_id', true)`.
- The Worker reaches Neon only through Hyperdrive config `learn-mcp-step-06` (`e7cbe77fec5b4367b1aab18600e10164`). Origin is the direct (non-pooled) host, user `stockroom_connector`, 10 origin connections, and query caching is disabled.
- `BETTER_AUTH_SECRET` is a Worker secret, set with `wrangler secret put`; it is not in the repo.
- Checks against the production branch as `stockroom_connector`: with no company set, `orders` returns 0 rows (fails closed); with `org_demo` set for one transaction it returns 24 orders and 8 customers; rows of another company return 0; an order inserted for another company is refused (42501); `TRUNCATE` is refused (42501); `CREATE TABLE` is refused (42501); `public.schema_migrations` cannot be read (42501).

- The company from `whoami` is `00b94c0703d64c4698c390b4290875c4`. After sign-in I set `SEED_ORG_ID` to it and ran `npm run db:seed` against the direct host. Checked as `stockroom_connector`: that company sees 24 orders, 72 order items, 8 customers and 9 products; a different company id sees 0 rows in every table.

## Tenant isolation checks

- The disposable PostgreSQL integration check walks all 11 business tables as `stockroom_connector`, verifies that rows from another company are hidden, and attempts a cross-company order insert. Weakening `orders.tenant_isolation` to `WITH CHECK (true)` makes that insert succeed, so the matrix flags the defect. The test rolls back the policy change.
- The `forTenant` regression check calls the order query with a stale session tenant. It cannot return the expected company's page, so the own-company result assertion catches a call made outside the transaction-scoped helper.
- RLS alone cannot detect a missing `org_id` predicate: an unfiltered query still returns only the current tenant's rows. `assertTenantPredicates` checks the actual centralized read-query strings; the test removes a predicate from a copy of one query and confirms that this separate guard rejects it.

The migration and seed paths set `app.tenant_id` with a transaction-local parameter. The demo copy reads under `org_demo` in one transaction, then writes under the selected company in a second transaction.

## Privilege boundary

`stockroom_connector` receives no `TRUNCATE`, schema-create, view, or application-function privileges. The migration revokes the ordinary `TRUNCATE` privilege from the table-owning migration role as well, and the privilege test checks both roles. The owner still has grant options and could deliberately grant `TRUNCATE` again; the migration check ensures it is not enabled in the deployed configuration.

Reflection:
- I learned how a Worker reaches Neon through Hyperdrive with a low-privilege connector role, and how row-level security plus a tenant helper keeps one company's rows hidden from another.
- The hardest part was keeping the direct and pooled Neon hosts straight, and making sure migrations and seeds used the direct host so temp tables survived.
- Next I will learn how to build cross-tenant tests and how to move the same server to multi-tenant routing in step 07.

## Retired after grading (2026-12-21)

The step-06 D1 database `learn-mcp-step-06-auth` (`e04a43d9-c908-46f2-abca-017b8e156b2a`) was exported to `C:/Users/DELL/AppData/Local/Temp/d1-export/step-06-auth.sql` and then deleted to free a D1 slot for step 18 on the free plan. Its Neon branch and Hyperdrive config stay. Sign-in on the still-deployed `learn-mcp-step-06` Worker stops working; retire it in the Cloudflare dashboard.
