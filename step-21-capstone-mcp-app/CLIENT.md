# CLIENT.md — Stockroom Inventory

Client: Acme Hardware (classmate playing the owner)
Date: [confirm: real interview date — 2026-12-25 is a placeholder]

## Discovery notes (30-minute interview)

- How they track stock today: spreadsheets (Google Sheets) / paper counts / QuickBooks POS
- Pain points: stock-outs not visible, manual reorder takes 2 hours/week, supplier emails get lost
- Who uses it: one part‑time clerk, the owner (manager role)
- What they already tried: Excel, a cheap inventory app (crashed on low stock), nothing else
- Must-have: real‑time low‑stock alert, fast PO creation from chat, one view of all suppliers
- Nice-to-have: auto‑generated reorder suggestions, email receipts, multi‑user roles
- Budget signal: "We would pay $30 a month if it saves us 5 hours a week"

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

> ⚠️ **Placeholders — confirm with your client or replace with real notes before the commit.** "What we showed" matches the staging demo; the date, people, quotes and follow-ups below are examples only.

- Date: [confirm: real demo date — 2026-12-25 is a placeholder]
- Attendees: [confirm: who attended]
- What we showed: low-stock list, create PO, approve PO, plan usage, weekly stock check
- Feedback (their words): [confirm: real words from the demo — placeholder: "I like that I can just ask and it shows me the stock table."]
- Objections: [confirm: real objection — placeholder: "I don't want to type in the chat all day; can you add a button?"]
- Follow-ups: [confirm: real follow-up — placeholder: add a quick-access button for the most common actions]

## Acceptance tests (in the client's words)

All tests were run on staging (`https://learn-mcp-step-21-development.osqazi.workers.dev/mcp`) in claude.ai and Claude Desktop. Full evidence is in `VERIFICATION.md` and `EVAL.md`.

1. "I can ask what is low on stock and see a list." — Passed (staging, version `98e45067-b5e7-4e30-ab4f-0f39592e337b`): `get_low_stock_items` returned Washer M8, 12 on hand, reorder 50, below by 38.
2. "I can create a purchase order to a supplier from chat." — Passed (staging, 25-prompt pass): `create_purchase_order` created draft PO-1 to S-1, 10 × P-100 at 5.00, total 50.00; stock unchanged.
3. "A manager can approve a PO and I can see it is approved." — Passed (staging, 25-prompt pass): `approve_purchase_order` approved PO-1; stock unchanged.
4. "I can receive a PO and stock goes up." — Passed (staging, 25-prompt pass): `receive_purchase_order` received PO-1; total units 140 → 150 (+10 of P-100).
5. "Two companies never see each other's data." — Passed (staging, version `98e45067-b5e7-4e30-ab4f-0f39592e337b`): a second user with a new empty company saw no products, suppliers, purchase orders or stock summary, and P-100 and PO-1 were not found (`cross-tenant.png`). Also covered by `test/tenant-isolation.test.ts`.

## Project defence

- Video link: _to be recorded_
- One tool explained end to end: _which tool_
- One tenant-isolation decision explained: _which decision_
PY