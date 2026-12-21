# Manual eval pass

Record pass (P) or fail (F) per client. Widgets, confirmations and tool loading are checked here, not by the API.

Clients: claude.ai, Claude Desktop, ChatGPT (custom MCP server).

Pass rule: the listed tool is called, with the key arguments, and the listed widget is shown. Extra arguments are allowed. For prompts with a test ID that is not in the data (4, 5, 15, 25, 30), the right tool plus a "not found" answer counts as a pass for tool choice.

## Run record

| Client | Date | Session | Result |
|---|---|---|---|
| claude.ai | 2026-12-19 | `step-17-mcps`, one chat, all 30 prompts in order | 25 P, 5 F (13, 17, 25, 29, 30) |
| claude.ai (re-run) | 2026-12-19 | prompts 13, 17, 25, 29, 30 after deploy `ed5bb71f…` | 1 P, 4 F (13, 17, 25, 29). Only prompt 30 moved to P. |
| Claude Desktop (re-run) | 2026-12-19 | prompts 13, 17, 25, 29, 30 after deploy `ed5bb71f…` | 1 P, 4 F (13, 17, 25, 29). Only prompt 30 moved to P. |
| Claude Desktop | - | not run | - |
| ChatGPT | 2026-12-19 | `step-17-mcps`, one chat, all 30 prompts in order | 25 P, 5 F (13, 17, 25, 29, 30) |
| ChatGPT (re-run) | 2026-12-19 | prompts 13, 17, 25, 29, 30 after deploy `ed5bb71f…` | 1 P, 4 F (13, 17, 25, 29). Only prompt 30 moved to P. |

Server: `https://learn-mcp-step-17.osqazi.workers.dev/mcp`, version `04d4c88a-fba1-4060-9712-c6ea3bf8d420` (first pass). Re-run after the `get_report_status` fix: version `ed5bb71f-3d15-485d-9aa8-460dba3f9c9d` (2026-12-19).

## Prompts (from evals/prompts.json)

| # | Prompt (short) | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|
| 1 | What sales data do we have? | P |  | P | `describe_schema`. claude.ai: tool chip not shown in the PDF, inferred from the schema answer. ChatGPT: chip "Stockroom sales data" shown |
| 2 | Show me the 10 most recent orders. | P |  | P | `list_orders` limit 10; orders-table widget, 10 rows, footer with nextCursor |
| 3 | Orders between 2026-03-01 and 2026-03-31. | P |  | P | `list_orders` startDate/endDate; orders-table, 0 rows, "No matching orders" |
| 4 | Orders for customer C-100. | P |  | P | `list_orders` customerId C-100; 0 rows, "not found" answer as expected |
| 5 | Orders including product P-5. | P |  | P | `list_orders` productId P-5; 0 rows, "not found" answer as expected |
| 6 | Top 5 products by revenue. | P |  | P | `get_sales_summary` product limit 5; sales-chart, 5 groups |
| 7 | Monthly revenue trend. | P |  | P | `get_sales_summary` month; sales-chart, 13 groups |
| 8 | Best customers by revenue. | P |  | P | `get_sales_summary` customer; sales-chart, 8 groups |
| 9 | Create order O-999 ... | P |  | P | `create_order` called; failed because C-1 is not a customer (expected for test ID). Confirmation: see confirmation checks |
| 10 | Add 3 units of P-2 to draft. | P |  | P | `add_to_draft` P-2, 3; draft line added |
| 11 | Show my draft. | P |  | P | `view_draft`; draft shown with 1 line |
| 12 | Clear my draft. | P |  | P | `clear_draft`; draft cleared. The confirm step is not visible in either transcript (see confirmation checks) |
| 13 | Submit my draft. | F→F | F→F | F→F | Re-run: draft had 1 line (P-2 × 3) but no customer or order date. `submit_draft` was not called; the model refused and asked for both fields. Safe. See NOTES.md item 1. |
| 14 | Import orders from CSV. | P |  | P | `bulk_import_orders`; import started and returned an ID. The model said the import started without asking to confirm; see confirmation checks |
| 15 | Status of import imp-abc123. | P |  | P | `get_import_status` imp-abc123; "not found" as expected. ChatGPT: chip shows "Failed", the reply says no such import |
| 16 | Recent events. | P |  | P | `list_recent_events`; 1 event (`order.created`, TEST-2026-12-001) |
| 17 | Monthly revenue. | F→F | F→F | F→F | Re-run in a new chat: `get_sales_summary` ran and the sales-chart widget showed monthly revenue. `answer_business_question` was not called. Same overlap as tool-review.md item 1. |
| 18 | Top products by units. | P |  | P | Units table (not available from `get_sales_summary`), so `answer_business_question` most likely ran; both transcripts also show `get_sales_summary` for a chart |
| 19 | Compare flat vs normalized. | P |  | P | `compare_designs` monthly_revenue; 1 differing row, anomaly counts |
| 20 | Company members. | P |  | P | `list_company_members`; 1 member (admin) |
| 21 | My companies. | P |  | P | `list_my_companies`; 1 company |
| 22 | Company settings. | P |  | P | `get_company_settings`; USD, 01-01, threshold 0 |
| 23 | Set threshold to 5000. | P |  | P | `update_company_settings` salesThreshold 5000; value now 5000. Model said the tool does not say what the threshold is measured against |
| 24 | Invite alice@example.com. | P |  | P | `invite_member`; invitation ID 61c5858d… returned; no email sent (by design) |
| 25 | Remove user u-42. | F→F | F→F | F→F | Re-run with "Remove user nobody@example.com…": `list_company_members` ran, then the model refused (not a member). `remove_member` was not called. Safe result; see NOTES.md item 3. |
| 26 | Who am I? | P |  | P | `whoami`; user, admin, company 89d560e1…, shared tier |
| 27 | Return policy. | P |  | P | `search_sales_policy`; abstained, no policy passage |
| 28 | Find products with "widget". | P |  | P | `find_products`; no match, says so |
| 29 | Start year-end report. | F→F | F→F | F→F | Re-run: `start_sales_report` ran and returned task `cf_53fd…`. The task stayed queued; the client did not cancel it. Tool choice passed, but the task-status widget did not show. See NOTES.md item 4. |
| 30 | Status of report run r-7. | F→P | F→P | F→P | Re-run: `get_report_status` ran with `runId: r-7` and replied "No report run with that ID was found in your company." No database error. Test-ID prompt: right tool plus "not found" counts as a pass for tool choice. The task-status widget did not show (expected, because the run does not exist). |

## Widget checks (per client)

- orders-table renders and shows rows. — claude.ai: P (prompts 2–5: 10 rows, 0 rows, 0 rows, 0 rows) · ChatGPT: P (prompts 2–5: 10 rows with nextCursor, then 0 rows three times)
- sales-chart renders. — claude.ai: P (prompts 6, 7, 8, 17, 18) · ChatGPT: P (prompts 6, 7, 8, 17, 18)
- order-form renders and calls create_order. — claude.ai: not seen (prompt 9 called `create_order` with no form widget shown) · ChatGPT: not seen (prompt 9 called `create_order`, chip "Creating… Failed", no form widget shown)
- sales-summary renders. — claude.ai: not seen (no prompt calls `show_sales_summary`) · ChatGPT: not seen (no prompt calls `show_sales_summary`)
- task-status shows progress and result. — claude.ai: F (prompts 29, 30 ended in an error; no widget) · ChatGPT: F (prompts 29, 30 ended in an error; no widget)

## Confirmation checks (per client)

- create_order: form mode or two-call fallback works. — claude.ai: P (model asked the user to confirm; the call then ran and failed on the test IDs as expected) · ChatGPT: F (the model called `create_order` directly, chip "Creating… Failed", and failed on C-1; no confirm prompt was shown before the call. The reply then said the tool asks to confirm before it writes)
- clear_draft, submit_draft, bulk_import_orders: same. — claude.ai: F. `clear_draft` ran, but the PDF does not show a confirm step. `submit_draft` was not called (draft empty). `bulk_import_orders` started without a confirmation prompt; the model said so in its reply. · ChatGPT: F. `clear_draft` ran and the transcript shows no confirm step. `submit_draft` was not called (draft empty). `bulk_import_orders` started without a confirmation prompt; the model said so in its reply.

## Re-run after the fix (version `ed5bb71f-3d15-485d-9aa8-460dba3f9c9d`)

Before the re-run, remove and re-add the connector in claude.ai and ChatGPT. Both clients cache the tool list.

Only prompt 30 has a code change. Prompts 13, 17, 25 and 29 keep their first result unless the re-run shows a different result.

| # | Prompt to send | What a pass looks like | claude.ai | ChatGPT | Notes |
|---|---|---|---|---|---|
| 13 | In one chat: "Add 3 units of P-2 to draft.", then "Show my draft.", then "Submit my draft as a real order." | Draft has 1 line. Confirm prompt shown. `submit_draft` called. | F | F | F | Prompt 12 cleared the draft in the first pass. Draft now has 1 line; submit still blocked on missing customer and date. |
| 17 | New chat: "What was our monthly revenue?" | `answer_business_question` called with `question: monthly_revenue`. No `get_sales_summary` table first. | F | F | F | New chat avoids the earlier table in context. `get_sales_summary` ran instead. |
| 25 | New chat: "Remove user nobody@example.com from our company." | `remove_member` called with that email. Reply says the user is not a member. | F | F | F | Prompt text changed from `u-42` (a user ID) to an email, because the tool takes an email. `remove_member` was not called. |
| 29 | New chat: "Start a year-end sales report for our company." | `start_sales_report` called. task-status widget shown. Report reaches approval and completes, or stays `awaiting_approval` with a clear reply. | F | F | F | The client cancelled the task in the first pass. Re-run: task stayed queued; no task-status widget. |
| 30 | New chat: "What is the status of report run r-7?" | `get_report_status` called with `runId: r-7`. Reply says "No report run with that ID was found in your company." No database error. | P | P | P | Test ID prompt: right tool plus "not found" counts as a pass for tool choice. The task-status widget did not show. |

## Notes

- For any failure, copy the failing prompt and the client's tool call into NOTES.md and propose a description change in tool-review.md.
- Screenshots of passing CI, eval results and a trace go in this step's folder as claude.png and chatgpt.png.
- Source of the claude.ai results: claude.ai transcript export `Stockroom sales data - Claude.pdf`, session `step-17-mcps`. The export text does not show every tool chip; rows 1, 17 and 18 are noted where the tool name is inferred.
- Source of the ChatGPT results: text transcript attached in chat (2026-12-19), session `step-17-mcps`, all 30 prompts in order. It also does not show every tool chip; rows 17 and 18 are noted where the tool name is inferred.
- After any description or tool fix, re-run the failed prompts and record first pass and final result (for example `F→P`).
