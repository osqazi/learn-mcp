# CLIENT.md — Stockroom Inventory

Client: Stockroom Inventory self-test (no external client; no classmate played the owner)
Date: 2026-12-25 (my own test run)

> Note: this is my own test of the app against Stockroom's brief and the seeded demo company in staging. No outside business or classmate was interviewed or attended a demo. The discovery notes below are the assumptions from the brief, and the demo notes are my own observations. I did not invent client quotes.

## Discovery notes (assumptions from the brief)

- Buyer I picture: a small distributor or retailer with one stockroom, an owner-manager and one part-time clerk.
- How they track stock today: spreadsheets (Google Sheets) / paper counts / QuickBooks POS.
- Pain points: stock-outs not visible, manual reorder takes 2 hours/week, supplier emails get lost.
- Who uses it: one part-time clerk, the owner (manager role).
- What they already tried: Excel, a cheap inventory app (crashed on low stock), nothing else.
- Must-have: real-time low-stock alert, fast PO creation from chat, one view of all suppliers.
- Nice-to-have: auto-generated reorder suggestions, email receipts, multi-user roles.
- Budget signal: "We would pay $30 a month if it saves us 5 hours a week." (assumption from the brief)

## One-page proposal

### Scope (in)

- Stock levels per product, low-stock alerts.
- Suppliers and purchase orders (draft, approve, receive, cancel).
- Per-company settings (reorder threshold, approvers, currency).
- Chat-driven screens in Claude and ChatGPT.
- Staff and manager roles.

### Out of scope (not in this version)

- Company SSO.
- Enterprise dedicated database.
- Search by meaning over documents.
- Background bulk imports.
- Long-running reports.
- Push events to other systems.
- Mobile native app.

## Price

- Free: $0/month (500 tool calls, 1 seat).
- Pro: $29/month (5,000 tool calls, 5 seats).
- Team: $99/month (50,000 tool calls, 25 seats).
- Cost behind the price: Workers Paid ~$5, Neon ~$19, Stripe fees 2.9% + 30c, support time.
- Margin target: ~60% on Pro after costs.

## Live demo notes

- Date: 2026-12-25
- Attendees: me only (self-test; no client attended)
- What I showed: the 25-prompt pass in claude.ai, Claude Desktop and ChatGPT against staging: low-stock list, stock table, KPI dashboard, create PO, approve PO, plan usage widget and the weekly stock check prompt.
- Feedback (my observations from the test runs): plain questions such as "What is low on stock?" bring the right stock table and KPI dashboard in Claude and ChatGPT. The `weekly_stock_check` prompt has to be started by me from the + menu under the connector, because the model cannot start MCP prompts as tools. Signing up in production created a new empty company, so the demo data is only in the staging company.
- Objections (limits I found myself): the weekly review does not check open purchase orders, so a product already on order can still show as low. The 25 prompts could not exercise `create_supplier`, `cancel_purchase_order` or `start_po_approval`, because the model did not choose those tools. The model also reported a gap in the reorder-review skill (the buffer value is undefined) and no tool to link a product to a supplier.
- Follow-ups: seed demo data for each new company (or add an import tool), add open purchase orders to the weekly review, link the low-stock report to open POs, and record the demo and defence videos.

## Acceptance tests (in the buyer's words)

All tests were run on staging (`https://learn-mcp-step-21-development.osqazi.workers.dev/mcp`) in claude.ai and Claude Desktop. I wrote the tests from the brief and ran them myself. Full evidence is in `VERIFICATION.md` and `EVAL.md`.

1. "I can ask what is low on stock and see a list." — Passed (staging, version `98e45067-b5e7-4e30-ab4f-0f39592e337b`): `get_low_stock_items` returned Washer M8, 12 on hand, reorder 50, below by 38.
2. "I can create a purchase order to a supplier from chat." — Passed (staging, 25-prompt pass): `create_purchase_order` created draft PO-1 to S-1, 10 × P-100 at 5.00, total 50.00; stock unchanged.
3. "A manager can approve a PO and I can see it is approved." — Passed (staging, 25-prompt pass): `approve_purchase_order` approved PO-1; stock unchanged.
4. "I can receive a PO and stock goes up." — Passed (staging, 25-prompt pass): `receive_purchase_order` received PO-1; total units 140 → 150 (+10 of P-100).
5. "Two companies never see each other's data." — Passed (staging, version `98e45067-b5e7-4e30-ab4f-0f39592e337b`): a second user (org `68e3940f3cca44db859651aad8c4ad57`) saw only its own products (P-201, P-202, P-203) and suppliers (S-3, S-4); P-100, P-101, P-102, P-103 and PO-1 were not found. The first company (org `d498474ed96f4f59b0609e8a43a67527`) retains P-100 to P-103 and PO-1 (`cross-tenant.png`). Both companies are now seeded with `scripts/seed.ts` (`SEED_ORG_ID` and `SEED_ORG_ID_2`). Also covered by `test/tenant-isolation.test.ts`.

## Project defence

- Video link: https://youtu.be/-7Cvd6Lsxac
- One tool explained end to end: `approve_purchase_order` — manager role check, elicitation confirmation via `confirmAction` in `src/confirm.ts`, then `approvePurchaseOrder` in `src/stock-data.ts` updates the PO status with RLS-scoped SQL.
- One tenant-isolation decision explained: row-level security by `org_id` — every query is scoped to the signed-in company's `org_id` through `current_setting('app.tenant_id', true)`, with no tool input accepting a company or user ID, so cross-tenant access is blocked at the database layer.
