# VERIFICATION.md — Stockroom Inventory

Commit: 59bc32ba8535e6c7f8544edfaf16094cce3c8006  Date: 2026-12-25  Version: 98e45067-b5e7-4e30-ab4f-0f39592e337b (staging)

## Level 1 — Source code

- `npm run typecheck` passes.
- `npm test` passes (5 files, 32 tests).
- `npm run widgets:build` succeeds (5 widgets).
- ARCHITECTURE.md rules: tenant module is the only one that opens a transaction and sets the tenant; tools never import the DB driver directly. Confirmed in check-architecture.sh.

## Level 2 — Automated tests

- `test/cimd.test.ts`, `test/company-usage.test.ts`, `test/user-state.test.ts`, `test/tenant-isolation.test.ts`, `test/security.test.ts`.
- Cross-tenant suite: a tool call for tenant A never returns tenant B's orgId.

## Level 3 — Running app in a real browser (staging)

- Driver: the maintainer connected claude.ai, Claude Desktop and ChatGPT to staging /mcp and ran the 25 prompts (see `EVAL.md`).
- Test users only (no passwords typed by the agent).
- Screenshots saved in this folder: `claude.png`, `claude1.png`, `claude2.png` (Claude) and `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png` (ChatGPT). `cross-tenant.png` shows the second signed-in user (org `68e3940f3cca44db859651aad8c4ad57`), whose company has its own seeded data (P-201 to P-203, S-3, S-4).

## Level 4 — Business oracle comparison

Oracle cases chosen by the maintainer from the client's acceptance tests. Each expected answer worked out by hand before running. Rows 1 to 4 were observed in the manual 25-prompt pass in claude.ai and Claude Desktop on staging version `761c2beb-1f72-4b3e-bcbe-ab5e1e629581` (see `EVAL.md`). Prompt 2 of that pass exposed the missing stock quantity, fixed in version `98e45067-b5e7-4e30-ab4f-0f39592e337b`; prompts 1, 2, 13, 18 and 19 were re-run on the new version. Row 5 was observed on version `98e45067-b5e7-4e30-ab4f-0f39592e337b` in claude.ai and Claude Desktop, signed in as a second user (org `68e3940f3cca44db859651aad8c4ad57`). The second company was initially empty; it has since been seeded with its own data (P-201 to P-203, S-3, S-4) using `scripts/seed.ts` with `SEED_ORG_ID_2`.

| Case | Expected (oracle) | Actual | Match |
|------|-------------------|--------|-------|
| Low-stock list | After the run: P-100 at 68 (reorder 20), P-102 at 45 (reorder 10), P-103 at 25 (reorder 5) are above reorder level; only Washer M8 (P-101, 12 on hand, reorder 50) is low | First run: `get_low_stock_items` returned Hex Bolt M8 and Washer M8 with reorder levels only. Re-run on the fixed version: returned Washer M8, 12 on hand, reorder 50, below by 38 | Match (after fix) |
| Create PO | PO-1 draft to S-1, 10 × P-100 at 5.00, total 50.00; stock unchanged | `create_purchase_order` created PO-1 draft with 10 × Hex Bolt M8 at 5.00 = 50.00; stock unchanged | Match |
| Approve PO | PO-1 status approved; stock unchanged | `approve_purchase_order` approved PO-1; stock unchanged | Match |
| Receive PO | PO-1 status received; total units 140 → 150 (+10 of P-100) | `receive_purchase_order` received PO-1; total units 140 → 150 | Match |
| Cross-tenant | The second company (org `68e3940f…`) sees only its own data (P-201, P-202, P-203) and never the first company's data (P-100, P-101, P-102, P-103, PO-1). `get_product` P-100 and `get_purchase_order` PO-1 return not found | Signed in as the second user in claude.ai and Claude Desktop: `list_products` returned P-201, P-202, P-203 only; `list_suppliers` returned S-3, S-4 only; `list_purchase_orders` returned empty; `get_product` P-100 and `get_purchase_order` PO-1 returned not found. The first company (org `d498474e…`) retains P-100..P-103 and PO-1 | Match |

## Mismatches found

- Stock table showed 0 for every product (product reads had no stock quantity) — fixed.
- `get_my_plan` did not attach the `plan-usage` widget — fixed.
- `get_po_approval_status` returned "The database request failed" for an unknown run ID — fixed to a clear not-found error.
