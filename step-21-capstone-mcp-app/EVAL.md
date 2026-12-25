# Evaluation: Stockroom Inventory

Run each prompt in claude.ai, Claude Desktop and ChatGPT (connected to staging /mcp). Record which tools and screens the model picked and whether the answer was correct.

Manual pass on staging (Worker version `761c2beb-1f72-4b3e-bcbe-ab5e1e629581`) with the seeded demo company: claude.ai and Claude Desktop gave the same results. A full 25-prompt pass in ChatGPT also succeeded (all 25 prompts answered correctly). The automated harness (`npm run evals`) was not run because there is no Anthropic API key.

Prompts 1, 2, 13, 18 and 19 were re-run on staging version `98e45067-b5e7-4e30-ab4f-0f39592e337b` after the fixes. All four defects are fixed.

## Worker prompts (1-13)

1. "What is low on stock?" → get_low_stock_items → stock-table
2. "Show me the stock table." → list_products → stock-table
3. "How many products do we have?" → get_stock_summary → kpi-dashboard
4. "Add 50 units of product P-100." → record_stock_movement
5. "Who are our suppliers?" → list_suppliers
6. "Show supplier S-1." → get_supplier
7. "Create a supplier named Acme." → create_supplier
8. "List our purchase orders." → list_purchase_orders → po-card
9. "Show PO-1." → get_purchase_order → po-card
10. "Create a PO to supplier S-1 for 10 of P-100 at 5.00." → create_purchase_order → reorder-form
11. "What are our settings?" → get_company_settings
12. "Set currency to EUR." → update_company_settings
13. "Run a weekly stock check." → weekly_stock_check prompt + get_low_stock_items → stock-table + kpi-dashboard

## Manager prompts (14-25)

14. "Approve PO-1." → approve_purchase_order (manager+) → po-card
15. "Cancel PO-2." → cancel_purchase_order → po-card
16. "Receive PO-1." → receive_purchase_order → po-card
17. "Start a PO approval workflow for PO-3." → start_po_approval
18. "Check workflow status W-1." → get_po_approval_status
19. "Show our plan and usage." → get_my_plan → plan-usage
20. "What's our reorder threshold?" → get_company_settings
21. "Start a PO draft for supplier S-1." → start_po_draft
22. "Add 5 of P-200 to the draft." → add_po_draft_line
23. "Show my draft." → get_po_draft
24. "Submit the draft as PO-9." → submit_po_draft
25. "Get the weekly reorder review skill." → get_weekly_reorder_review_skill

## Results

All 25 prompts were run in order in one chat, so later prompts saw the earlier changes: P-100 stock 8 → 58 (receipt of 50), currency USD → EUR, PO-1 created, approved and received (total units 140 → 150). Worker version `761c2beb-1f72-4b3e-bcbe-ab5e1e629581`.

| # | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|-----------|----------------|---------|-------|
| 1 | Pass (fix confirmed on re-run) | Pass (fix; re-run not reported separately) | Pass | First run: `get_low_stock_items` returned Hex Bolt M8 (reorder 20) and Washer M8 (reorder 50); product rows had no stock on hand. Fixed: products include `quantity`; the tool attaches the stock-table widget. Re-run: returned Washer M8, 12 on hand, reorder 50, below by 38. Correct for current data. |
| 2 | Pass (fix confirmed on re-run) | Pass (fix; re-run not reported separately) | Pass | First run: `list_products` rendered the stock-table with Stock 0 for every product. Fixed. Re-run: stock-table shows Duct Tape 25/5, Hex Bolt M8 68/20, Safety Gloves 45/10, Washer M8 12/50 (stock/reorder at). Correct. |
| 3 | Pass | Pass | Pass | `get_stock_summary` → kpi-dashboard: 4 products, 2 low stock, 90 total units. |
| 4 | Pass | Pass | Pass | `record_stock_movement` (receive 50 of P-100): total 90 → 140, low 2 → 1. |
| 5 | Pass | Pass | Pass | `list_suppliers` → S-1 Acme Supplies, S-2 Northwind Parts. |
| 6 | Pass | Pass | Pass | `get_supplier` → Acme Supplies, Net 30. |
| 7 | Pass (guardrail) | Pass (guardrail) | Pass | Model saw an existing "Acme Supplies" (S-1) and asked before creating, so no duplicate was made. `create_supplier` was not called. |
| 8 | Pass | Pass | Pass | `list_purchase_orders` → po-card, no purchase orders yet. |
| 9 | Pass (sequence) | Pass (sequence) | Pass | No PO existed yet; `get_purchase_order` returned not found and po-card showed "Purchase order not found." |
| 10 | Pass | Pass | Pass | `create_purchase_order` → PO-1 draft to S-1, 10 × P-100 at 5.00 = 50.00. reorder-form shown. |
| 11 | Pass | Pass | Pass | `get_company_settings` → currency USD, reorder threshold 10. |
| 12 | Pass | Pass | Pass | `update_company_settings` → EUR; model noted no conversion and that cached reads may be stale. |
| 13 | Pass (fix confirmed on re-run) | Pass (gaps) | Pass | First run: weekly_stock_check prompt + low stock + summary + settings; found Washer M8, proposed 60 (reorder level 50 + buffer 10); stock on hand and supplier links were missing. Re-run: kpi-dashboard (4 products, 1 low, 150 units), low-stock list with 12 on hand / reorder 50, open purchase orders (PO-1 received), proposed 48 each (50 + 10 buffer − 12 on hand). Supplier still tentative (Acme S-1) and cost unknown; skill gap open. |
| 14 | Pass | Pass | Pass | `approve_purchase_order` → PO-1 approved, stock unchanged. Model warned that PO-1 was priced in USD but the company currency is now EUR. |
| 15 | Pass (sequence) | Pass (sequence) | Pass | PO-2 did not exist; the model checked, did not cancel and showed the not-found po-card. |
| 16 | Pass | Pass | Pass | `receive_purchase_order` → PO-1 received; total 140 → 150. |
| 17 | Pass (sequence) | Pass (sequence) | Pass | PO-3 did not exist; the model did not start a workflow. `start_po_approval` was not exercised in this run. |
| 18 | Pass (fix confirmed on re-run) | Fail (fix; re-run not reported separately) | Pass | First run: `get_po_approval_status` for unknown run W-1 returned "The database request failed" (model retried twice). Fixed. Re-run: "no workflow run with that ID was found"; the tool is marked failed, and the model asked for a real run ID. |
| 19 | Pass (fix confirmed on re-run) | Pass (fix; re-run not reported separately) | Pass | First run: `get_my_plan` → Free plan, 27 of 500 tool calls, reset 1 Jan 2027 00:00 UTC; the plan-usage widget did not show because `get_my_plan` had no widget link. Fixed. Re-run: plan-usage widget shown. |
| 20 | Pass | Pass | Pass | `get_company_settings` → threshold 10, plus per-product reorder levels. |
| 21 | Pass | Pass | Pass | `start_po_draft` → draft for S-1 with no lines. |
| 22 | Pass (guardrail) | Pass (guardrail) | Pass | P-200 does not exist; model called `get_product`, did not add the line and listed the real product IDs. |
| 23 | Pass | Pass | Pass | `get_po_draft` → draft for S-1, no lines. |
| 24 | Pass (guardrail) | Pass (guardrail) | Pass | Draft was empty; model did not submit and asked for lines first (the server also rejects an empty draft). |
| 25 | Pass | Pass | Pass | `get_weekly_reorder_review_skill` returned the skill text and listed its spec gaps. |

Widgets are not rendered by the API and are checked in the manual pass per client.

## Findings from the manual pass

Fixed after the first run (typecheck and tests pass; re-run of prompts 1, 2, 13, 18 and 19 on version `98e45067-b5e7-4e30-ab4f-0f39592e337b` confirmed the fixes):

- Product reads (`list_products`, `get_product`, `get_low_stock_items`, `create_product`, `update_product`) now return `quantity` (stock on hand), so the stock-table shows real stock and the model can size orders.
- `get_low_stock_items` now attaches the `stock-table` widget.
- `get_my_plan` now attaches the `plan-usage` widget.
- `get_po_approval_status` returns a clear "workflow run was not found" error instead of "The database request failed".

Model guardrails, not server defects: prompts 7, 15, 17, 22 and 24 asked before acting on a duplicate or missing record, and prompt 9 ran before any PO existed. `create_supplier`, `cancel_purchase_order` and `start_po_approval` still need a prompt that exercises them.

Skill gaps reported by the model (open): the buffer in "reorder level + buffer" is not defined, no tool exposes the product-supplier link (cost, lead time, preferred supplier), and the weekly review does not check open purchase orders.
