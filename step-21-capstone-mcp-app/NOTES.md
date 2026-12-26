# Notes: Step 21 Capstone (Stockroom Inventory)

Live `/mcp` URL (staging): https://learn-mcp-step-21-development.osqazi.workers.dev/mcp (version 98e45067-b5e7-4e30-ab4f-0f39592e337b)
Live `/mcp` URL (production): https://learn-mcp-step-21.osqazi.workers.dev/mcp (Worker `learn-mcp-step-21`, version dc06024e-2444-4e60-bd80-b2e8891c61eb, deployed 2026-12-25; Workflow `learn-mcp-step-21-po-approval-production`)

Practice: 1 B, 2 C, 3 A, 4 D, 5 A, 6 B, 7 C, 8 D, 9 D, 10 A, 11 B, 12 A, 13 D, 14 C, 15 B

## Setup (done)

- **D1 database**: Created `learn-mcp-step-21-auth` (ID `01ab6599-2e3a-46ab-b7f3-81f0f8861be4`) by retiring `learn-mcp-step-11-auth`. Created `learn-mcp-step-21-auth-production` (ID `f0fd5743-c518-4800-b5fc-3dc0556b7302`) by retiring `learn-mcp-step-12-auth`. Auth migrations applied to both.
- **Neon branch**: Created `step-21` from `step-20` on project `frosty-union-85095072`. Host: `ep-super-flower-bily6jw9.c-5.ap-southeast-1.aws.neon.tech`, database: `neondb` (the connection string holds a password, so it is not written here). Inventory schema applied. Hyperdrive config `7f8470b31b614a7facae260ca3f0d28d` created and wired in `cloudflare.config.ts`.
- **Better Auth SSO**: Only add the SSO plugin if the client requires company SSO (e.g. enterprise customers with their own IdP). If not, the default email/password sign-in remains.

---


## Product

Stockroom Inventory: an AI-native inventory and purchasing app for small distributors and retailers. Staff run the stockroom by asking Claude or ChatGPT, and the right screen appears in the chat.

## Tenants and roles

- Sign-in via Better Auth + D1 (step 4). A company is an organization. Roles: `staff` and `manager`.
- Tenant context (`orgId`, `userId`, `role`, `tier`) is resolved once per request from the verified token and re-checked against the database on every request.
- No tool takes a company or user ID. No switch-company tool.
- Shared tables with row-level security by default. The enterprise tier (dedicated Neon database) is left out for now.

## Neon tables (core, normalized to 3NF)

- `products` (product_id, org_id, sku, name, description, unit, reorder_level, created_at, updated_at)
- `suppliers` (supplier_id, org_id, name, contact_name, email, phone, terms, created_at, updated_at)
- `product_suppliers` (product_id, supplier_id, org_id, cost, lead_days, is_primary)
- `stock_levels` (product_id, org_id, quantity, updated_at)
- `stock_movements` (movement_id, org_id, product_id, quantity, movement_type, reason, user_id, created_at)
- `purchase_orders` (po_id, org_id, supplier_id, status, created_by, approved_by, approved_at, created_at, updated_at)
- `purchase_order_lines` (line_id, po_id, org_id, product_id, quantity, unit_cost)
- `company_settings` (org_id, key, value, updated_at) — reorder rules, approvers, thresholds

Every business row carries `org_id`. RLS is forced on every table using `current_setting('app.tenant_id', true)`, set per transaction through one helper, with a connector role that has no `BYPASSRLS`.

## Tools with annotations

Read-only (`readOnlyHint: true`, `openWorldHint: false`):

- `list_products` — search, filter and paginate products with stock levels
- `get_product` — by id or sku
- `list_suppliers`
- `get_supplier`
- `list_purchase_orders` — filter by status
- `get_purchase_order`
- `get_low_stock_items`
- `get_stock_summary` — KPIs
- `get_company_settings`

Write (`openWorldHint: false`):

- `create_product` (`destructiveHint: false`, `idempotentHint: false`)
- `update_product` (`destructiveHint: false`, `idempotentHint: true`)
- `create_supplier` (`destructiveHint: false`)
- `update_supplier` (`destructiveHint: false`, `idempotentHint: true`)
- `record_stock_movement` (`destructiveHint: true`) — changes stock; runs in a transaction
- `create_purchase_order` (`destructiveHint: false`) — draft
- `approve_purchase_order` (`destructiveHint: true`) — manager only, with elicitation confirmation
- `cancel_purchase_order` (`destructiveHint: true`)
- `receive_purchase_order` (`destructiveHint: true`) — updates stock
- `update_company_settings` (`destructiveHint: false`, `idempotentHint: true`)

All inputs validated with Zod 4, wrapped in `z.object(...)`. Every tool returns structured content plus a short text summary. Errors are recoverable and clear.

## Widgets (core)

- **Stock table** (`ui://stock-table`): products with stock levels and reorder status
- **Reorder form** (`ui://reorder-form`): create a purchase order or change reorder levels
- **PO card** (`ui://po-card`): purchase-order details with approve, receive and cancel actions
- **KPI dashboard** (`ui://kpi-dashboard`): stock value, low-stock count, pending purchase orders

Tool and widget descriptions are written so the model picks the right screen from the user's intent.

## Core built (instruction 4)

- Neon schema: `db/migrations/0001_inventory_schema.sql` with products, suppliers, product_suppliers, stock_levels, stock_movements, purchase_orders, purchase_order_lines, company_settings. Each table carries `org_id`, enables and forces RLS on `current_setting('app.tenant_id', true)`, and grants `stockroom_connector` without BYPASSRLS.
- Data module: `src/stock-data.ts` with list/get/create/update for products and suppliers, record stock movements, low-stock and stock summary, list/get/create/approve/cancel/receive purchase orders, and company settings.
- Core tools registered in `src/inventory-tools.ts` (18 tools): list_products, get_product, create_product, update_product, list_suppliers, get_supplier, create_supplier, record_stock_movement, get_low_stock_items, get_stock_summary, list_purchase_orders, get_purchase_order, create_purchase_order, approve_purchase_order (manager+), cancel_purchase_order, receive_purchase_order, get_company_settings, update_company_settings.
- Search by meaning: left out (per extras decision). Add pgvector if customers ask questions over long documents.
- Cross-tenant tests: `test/tenant-isolation.test.ts` (tool inputs carry no orgId/userId).

## Recommended extras

1. **Reference data and starter prompts (resources + prompts).** Need: staff ask the same questions each week (for example, "weekly stock check"). Why simpler isn't enough: tools alone give no starting context; resources and prompts give the model the supplier terms and a ready-made starting point. Cost: near zero (served from the Worker). Fallback: not needed; resources and prompts are core MCP.

2. **Fast, slightly stale data (Workers KV).** Need: quick lookups of the supplier catalog and per-company settings without hitting Neon each call. Why simpler isn't enough: reading Neon on every call adds latency and cost at scale. Cost: KV free tier covers small usage; about $0.50 per million reads beyond that.

3. **Consistent per-user state (Durable Objects).** Need: a purchase-order draft built over several messages, plus per-user rate limits. Why simpler isn't enough: Worker memory resets between requests, and KV is eventually consistent and can lose a change between messages. Cost: billed per request and duration; small for a draft object per user.

4. **Multi-step job with waiting (Workflows).** Need: purchase-order approval where a manager may take days, then the order is sent, the app waits for delivery confirmation and sends reminders. Why simpler isn't enough: one long tool call times out; a Queue retries but does not wait for an event. Cost: billed per step execution; small.

5. **Know-how (Skills over MCP).** Need: a `weekly-reorder-review` skill that checks low stock, proposes orders and explains them, plus a per-company playbook (reorder rules and approvers) served only to that company. Why simpler isn't enough: tools alone do not teach the model the procedure. Cost: near zero. Fallback for clients without Skills support: expose the skill content through a tool and a resource, so the model can still read and follow the procedure.

6. **Self-serve plans and billing.** Need: Stockroom sells this product to many companies, so plans per company with usage limits checked on every call and Stripe test-mode checkout. Why simpler isn't enough: invoicing each client by hand does not scale. Cost: Stripe fees (2.9% + 30 cents) plus Worker cost.

7. **Directory listing.** Need: customers should be able to find the product in Claude's and ChatGPT's directories. Why simpler isn't enough: a private URL alone is not discoverable. Cost: near zero (marketing work).

## Extras left out (one line each)

- **Company SSO:** customers are small retailers without their own identity providers; add the Better Auth SSO plugin when a customer asks.
- **Enterprise tier (dedicated database):** no customer requires its own database yet; revisit when one does.
- **Search by meaning (pgvector):** answers come from structured product and supplier data, not long documents; add pgvector when customers ask questions over supplier terms or policy documents.
- **Background work (Queues):** onboarding lists are small enough for a single paginated tool call; add Queues when a customer needs thousands-row imports with per-row error reporting.
- **Long-running work (Tasks):** the month-end valuation report runs in seconds for small catalogs; add Tasks (with a plain start-and-status fallback) when a catalog makes it exceed the request timeout.
- **Telling the client (Events):** clients ask or poll for now; add Events when a customer wants push alerts to another system.

## Fallbacks

Only Skills is chosen among the extensions with limited client support, so only it needs a fallback (skill content exposed via a tool and a resource). Tasks and Events are left out, so no fallback is needed for them.

## Extras built (instruction 6)

1. Reference data + starter prompts: resource `stockroom://reference/supplier-terms` and prompt `weekly_stock_check` (server.ts).
2. Workers KV cache: per-company settings cache in `get_company_settings`/`update_company_settings` (inventory-tools.ts), keyed by `tenantKey`.
3. Durable Objects: per-user PO drafts via `start_po_draft`, `add_po_draft_line`, `get_po_draft`, `submit_po_draft` (inventory-tools.ts, UserState DO).
4. Workflows: `PoApprovalWorkflow` plus `start_po_approval` and `get_po_approval_status` tools (po-approval-workflow.ts, server.ts).
5. Skills over MCP: shared `weekly-reorder-review` skill via SkillsExtension, plus fallback tool `get_weekly_reorder_review_skill` (inventory-tools.ts).
6. Self-serve billing: already present (`get_my_plan`, Stripe checkout/webhook in billing.ts).
7. Directory listing: handled by `listingMode` (full vs chatgpt) in index.ts.

## Architecture diagram (Mermaid)

```mermaid
flowchart LR
  Client[Claude / ChatGPT] -->|MCP over HTTP| Worker[Cloudflare Worker]
  Worker -->|Better Auth + D1| Auth[(D1 sign-in)]
  Worker -->|RLS per org| Neon[(Neon business data)]
  Worker -->|per-company settings| KV[(Workers KV)]
  Worker -->|per-user drafts & rate limit| DO[(Durable Objects)]
  Worker -->|PO approval| WF[(Workflows)]
  Worker -->|plan + usage| Usage[(CompanyUsage DO)]
  Worker -->|Stripe checkout + webhook| Stripe[Stripe test mode]
```

## Setup steps for a new client

1. Create the company in the admin console (Better Auth org).
2. Add users with roles `staff` or `manager`.
3. Set company settings (reorder threshold, approvers, currency).
4. Import the product catalog (CSV upload tool, or manual entry).
5. Connect Claude or ChatGPT to `https://learn-mcp-step-21.osqazi.workers.dev/mcp` with OAuth.
6. Run the first weekly stock check prompt to confirm data and widgets render.

## Known limits and fallbacks

- Free plan: 500 tool calls per month per company. Pro: 5,000. Team: 50,000.
- Neon free tier: 0.5 GB storage, 10 branches. Upgrade when a customer needs more.
- Workers free tier: 100k requests per day. Upgrade to Workers Paid for production.
- D1 free tier: 10 databases per account. Retire a graded step's database to create the step-21 auth database.
- Skills fallback: clients without Skills support use `get_weekly_reorder_review_skill` (tool) and `stockroom://reference/supplier-terms` (resource).
- Tasks and Events left out: no fallback needed.

## Three-minute demo script

1. (0:00) "What is low on stock?" → stock-table widget with low-stock rows highlighted.
2. (0:30) "Create a PO to Acme for 10 of SKU-100 at 5.00." → reorder-form, then po-card.
3. (1:00) "Approve PO-1." → confirmation dialog, then po-card shows approved.
4. (1:15) "Show our plan and usage." → plan-usage widget.
5. (1:30) "Run a weekly stock check." → weekly_stock_check prompt runs low-stock + summary, kpi-dashboard.
6. (2:00) "Start a PO draft for Acme, add 5 of SKU-200, show draft, submit as PO-9." → draft lines, then po-card.
7. (2:40) "Get the weekly reorder review skill." → skill content returned.
8. (2:55) Wrap up: every action scoped to the signed-in company.

## Suggested monthly price

- Free: $0 (500 tool calls, 1 seat, community support).
- Pro: $29/month (5,000 tool calls, 5 seats, email support). Target: small retailers with one stockroom.
- Team: $99/month (50,000 tool calls, 25 seats, priority support). Target: small distributors with multiple stockrooms.
- Reasoning: Pro price covers Workers Paid (~$5) + Neon (~$19) + Stripe fees with margin for support. Team price covers higher usage and multi-user support. Free tier is a funnel for trials.

## Release checklist and rollback

Checks (also run in CI by `.github/workflows/step-21.yml` on every push and pull request, jobs `typecheck`, `test` and `architecture-check`):

1. `npm run typecheck` passes.
2. `npm test` passes (5 files, 32 tests).
3. `bash scripts/check-architecture.sh` passes.
4. `npm run widgets:build` builds the 5 widgets.
5. Neon migrations for the target branch are applied (`npm run db:migrate`).
6. Re-run the 25 prompts in `EVAL.md` in claude.ai, Claude Desktop and ChatGPT, and check the oracle cases in `VERIFICATION.md`.

Staging and production (CI/CD):

7. Push to `main`. `.github/workflows/step-21.yml` runs the `typecheck`, `test` and `architecture-check` jobs, then `deploy-staging` (`npm run deploy:dev` in `step-21-capstone-mcp-app`), then `deploy-production` (`npm run deploy:prod`) after approval from the protected `production` environment. GitHub needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, the `staging` environment, and the `production` environment with required reviewers.
8. To deploy by hand: `npm run deploy:dev` for staging, or `npm run deploy:prod` for production.

Production: deployed 2026-12-25 as Worker `learn-mcp-step-21`, version `dc06024e-2444-4e60-bd80-b2e8891c61eb`. The first deploy used a local secrets file that is not committed: `npx cf deploy --mode production --secrets-file .secrets/production.env` (the file holds `BETTER_AUTH_SECRET`, `CONFIRMATION_STATE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). The Worker now keeps these secrets, so later deploys with `npm run deploy:prod` work without the file. To change a secret later: `npx cf workers secrets update <NAME> --worker learn-mcp-step-21`. Each environment has its own Workflow name, so `cf` does not reassign staging's Workflow.
9. Smoke test the production `/mcp` URL: sign in, list products and run one low-stock prompt.
   - Done 2026-12-25: `/mcp` without a token returns 401 (`missing authorization header`); the OAuth resource metadata and the auth server metadata return 200; `/api/auth/ok` returns `{"ok":true}`. Signed in on production and connected it in claude.ai, Claude Desktop and ChatGPT on 2026-12-25. First production calls: `list_products` returned no products and `get_low_stock_items` returned no low-stock items. Reason: sign-up in production created a new empty company (`Owais Qazi's Workspace`, org `f8fd12c2c5c6493c8c9f29adc1668072`) in the production D1, which is separate from staging; the seeded demo company is only in staging. The model cannot start MCP prompts as tools; the `weekly_stock_check` prompt is started by the user from the + menu under the connector.

Rollback steps (I have checked these and agree):

- **Code:** redeploy the last good version. Revert the bad commit in GitHub Desktop (`git revert <sha>`) and push, so CI deploys the reverted code. Or, in the Cloudflare dashboard, open the Worker, go to deployments and roll back to the previous version.
- **Database:** migrations only add and never rewrite old rows. If a bad migration must be undone, write a new forward migration on the Neon branch and apply it. Never edit a migration that has already run.
- **After rollback:** run the staging check again (sign in, list products, low-stock prompt) and note the rollback in `VERIFICATION.md`.

## What I would sell first

From the required reading, [Sell the work, not the software](https://agentfactory.panaversity.org/from-skills-to-income/sell-the-work-not-the-software/) and the three pages after it:

I would sell the weekly stock and reorder check first, not the software licence. Each week the buyer gets a finished low-stock report and a ready-to-send reorder list, with a person checking it before it goes out. My buyer is a small retailer or distributor with one stockroom and a part-time clerk, who loses hours each week checking stock and writing reorder emails. I would charge for the result, not seats: $5 for each accepted weekly report, with a minimum of $29 a month to cover running costs. That fits the budget signal in `CLIENT.md` (the buyer would pay $30 a month if it saves 5 hours a week).

## Submission status

- Evaluation results (25 realistic prompts, expected tools and screens, per client) — see EVAL.md (manual 25-prompt pass done in claude.ai, Claude Desktop and ChatGPT; all passed). Cross-tenant browser check in claude.ai and Claude Desktop with a second signed-in user (org `68e3940f3cca44db859651aad8c4ad57`): listed its own seeded products (P-201, P-202, P-203) and suppliers (S-3, S-4), never the first company's data — recorded in VERIFICATION.md Level 4 (`cross-tenant.png`).
- `VERIFICATION.md` at all four levels — see VERIFICATION.md (Level 4 complete; commit `73cfd0e043ebe653181fce9d571f7e844613bd3e` on line 3)
- `CLIENT.md` with discovery notes, proposal, price, demo feedback and acceptance test results — written from my own test run (no external client); defence video link and fields filled in
- Project defence link: https://youtu.be/-7Cvd6Lsxac
- Demo video link: https://youtu.be/fYwDOOxOMBk
- Release checklist and rollback — in this file; production deployed (version `dc06024e-2444-4e60-bd80-b2e8891c61eb`); rollback steps checked and agreed
- Required-reading paragraph — written above (service: weekly stock and reorder check; buyer: a small retailer or distributor with one stockroom; price: $5 per accepted weekly report, $29 a month minimum)
- Cross-tenant evidence: two sample companies both seeded (`SEED_ORG_ID` + `SEED_ORG_ID_2`). Company A (P-100..P-103, PO-1) and Company B (P-201..P-203, S-3, S-4) never see each other's data. Verified in Level 4.
- Directory listing URL — not submitted yet; `DISTRIBUTION.md` holds the submission pack. Record the URL here after I submit it

## Reflection

- What I learned: Building a client-ready MCP app is more than writing tools. Clear boundaries, tenant isolation and evidence at four levels turn a demo into a product a company can trust.
- What was hard and how I got past it: The manual 25-prompt pass found defects the tests missed (like a stock table that showed zero). I traced each one to its cause, fixed it, redeployed and re-ran the prompts until every client matched the oracle.
- What I will learn next on my own: I will write an automated eval harness that catches defects without a manual pass, and I will study pgvector search so the app can answer questions from supplier documents.
