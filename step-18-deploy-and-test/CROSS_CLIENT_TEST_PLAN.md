# Cross-client manual test plan

Run the same prompts in **claude.ai**, **Claude Desktop** and **ChatGPT**, and record what each client shows: the tool it calls, the widget it renders, and whether it asks for confirmation before a write.

- Production server (use for the screenshots): `https://learn-mcp-step-18.osqazi.workers.dev/mcp`
- Staging server (safe for repeated write tests): `https://learn-mcp-step-18-development.osqazi.workers.dev/mcp`

This plan covers all 32 tools (27 named tools and the 5 `show_*` widget tools) and all 5 widgets (`orders-table`, `sales-chart`, `order-form`, `sales-summary`, `task-status`).

> ⚠️ Writes on production change real rows in your sales database (orders, settings, policies, invitations). Use the "not found" test IDs in the prompts where shown. For the successful-write checks, run them on staging first, or accept small test rows on production.

## Run record

Fill one row per run.

| Client | Date | Chat / session | Server | Version ID | Passed | Failed |
|---|---|---|---|---|---|---|
| claude.ai | 2026-12-21 to 2026-12-23 | step-18-test | production | 33efb81b-3e0e-4092-bd11-397b5e4b00de | 33 (T1–T28, W1–W5) | 0 |
| Claude Desktop | 2026-12-23 | step-18-test | production | 33efb81b-3e0e-4092-bd11-397b5e4b00de | 33 (T1–T28, W1–W5) | 0 |
| ChatGPT | 2026-12-23 | step-18-test | production | 33efb81b-3e0e-4092-bd11-397b5e4b00de | 33 (T1–T28, W1–W5) | 0 |

Get the version ID with `npx cf workers deployments list --worker learn-mcp-step-18` in `step-18-deploy-and-test/`. Screenshots of a passing chat go in this folder as `claude.png` and `chatgpt.png`.

Redeployed 2026-12-23 after the order-form widget fix: production version `68662d0f-45bf-44de-bd83-19c5ad74c721`, staging (development) version `c4f46be9-dd70-4f63-ba08-0c588200e8a9`. Earlier claude.ai checks ran on version `85644220-cab9-4608-ae58-607412e0b70b`. Remove and re-add the connector in claude.ai before the W3 retest.

Redeployed 2026-12-23 after the `approve_report` error-message fix: production version `3dc8e39a-4b2f-46cc-9d87-aea3191ae552`, staging (development) version `4af13524-89f4-4835-ae95-3d8bbf79affb`. Remove and re-add the connector in claude.ai before the next run.
Redeployed 2026-12-23 after the Tasks approval fix (`tasks/get` asks for input only when the client can show the form; `get_report_status` includes the summary): production version `3a4ae579-2d1d-4166-8dea-bba94a71b307`, staging (development) version `f3fc6a75-f96a-4e08-816f-5b964b2e010f`. Remove and re-add the connector in claude.ai before the next run.
Redeployed 2026-12-23 after the third run still cancelled: `tasks/get` now always keeps an awaiting-approval run `working` and never sends `input_required`; the report summary counts orders as `count(distinct order_id)` so monthly and customer order counts match `totalOrders`. Production version `33efb81b-3e0e-4092-bd11-397b5e4b00de`, staging (development) version `76d61045-3d6c-463b-afa6-b27e0e34d394`. Remove and re-add the connector in claude.ai before the next run.

## Pass rule

A check passes when:

- the expected tool is called (shown in the client's tool chip or in its text), and
- the expected result or widget appears, and
- for a write tool that needs confirmation, the client shows the confirmation prompt (a form, or a summary with a token) **before** anything is written.

For prompts that use a test ID that may not exist (`C-1`, `P-2`, `u-42`, `imp-abc123`, `r-7`, `nobody@example.com`), the right tool plus a clear "not found" or validation answer counts as a pass. Extra arguments are allowed.

After any redeploy, remove and re-add the connector in claude.ai and ChatGPT: both clients cache the tool list.

## Before you start

- [x] Connect the production URL in **claude.ai** (Settings → Connectors → Add custom connector), sign in, and approve the tool list. Expected: 32 tools.
- [x] Connect the production URL in **Claude Desktop** (Settings → Connectors), sign in, and approve the tool list.
- [x] Connect the production URL in **ChatGPT** (Settings → Connectors → Advanced → Developer mode → Create), sign in, and approve the tool list.
- [x] In each client, start one new chat for this run and keep a copy of the transcript for the notes.
- [x] Confirm the server is signed in as an **admin** of your company (`whoami`, check T10). Two checks (T12, T27, T28) need the admin role; they return a clear "403 admin-only" message for a member, which is also a pass for that role.

Checklist format: each row has a checkbox for each client. Tick it when that client passes. Write a short note for any miss.

### Test data

A new company starts with no customers, products or orders. Until it has data, the orders and sales widgets stay empty and writes for `C-1`, `P-1` and `P-2` fail with a validation error.

To load the demo sales into your production company (company ID `0efcff9daadf4621925b4a7dc00b437c`, from `whoami`):

1. In the Neon console, open the `step-18-production` branch and copy its connection string.
2. Run the seed script in `step-18-deploy-and-test/` with your company ID:

```bash
DATABASE_URL='<step-18-production connection string>' SEED_ORG_ID='0efcff9daadf4621925b4a7dc00b437c' npm run db:seed
```

This copies 8 customers, 9 products and 24 demo orders (dates in 2025) into your company. A pass prints "Copied the demo sales to the selected company. Existing rows were left in place." Do not commit the connection string or paste it in chat.

Done 2026-12-23 with `neonctl`: the production company `0efcff9daadf4621925b4a7dc00b437c` now has 8 customers, 9 products, 24 orders and 72 order lines (dates in 2025). After loading data, T2, T3 and T4 passed in claude.ai on 2026-12-23. Retry T17 to T21, W1 and W2 with the real IDs below.

The demo IDs are customers `cust-ali`, `cust-bilal`, `cust-fatima`, `cust-hira`, `cust-jamal`, `cust-noor`, `cust-sara`, `cust-umar`, and products `prod-coffee`, `prod-flour`, `prod-hamper`, `prod-lentils`, `prod-oil`, `prod-rice`, `prod-soap`, `prod-sugar`, `prod-tea`.

## 1. Read-only tools

| ID | Tool | Prompt to send | What a pass looks like | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|---|---|
| T1 | `describe_schema` | What sales data do we have in this system? | Calls `describe_schema` and lists the sales tables (orders, products, customers). | [x] | [x] | [x] | |
| T2 | `list_orders` | Show me the 10 most recent orders. | Calls `list_orders` with limit 10 and renders the **orders-table** widget with up to 10 rows. | [x] | [x] | [x] | Passed 2026-12-23 after loading data: orders-table widget shown with rows. |
| T3 | `list_orders` (filters) | List orders placed between 2026-03-01 and 2026-03-31. | Calls `list_orders` with the date range; orders-table widget (0 rows with a clear empty state is fine). | [x] | [x] | [x] | Passed 2026-12-23: widget shown with 0 rows for the 2026-03 range (demo orders are dated 2025). Use `2025-03-01` to `2025-03-31` if you want rows. |
| T4 | `get_sales_summary` | Top 5 products by revenue. | Calls `get_sales_summary` with product grouping and limit 5; **sales-chart** widget with up to 5 bars. | [x] | [x] | [x] | Passed 2026-12-23 after loading data: sales-chart widget shown with bars. |
| T5 | `answer_business_question` | What was our monthly revenue? | Calls `answer_business_question` for monthly revenue and answers with a number or short table. No chart. | [x] | [x] | [x] | |
| T6 | `compare_designs` | Compare the flat spreadsheet design with the normalized tables for monthly revenue. | Calls `compare_designs` and shows whether the two designs agree, with counts. | [x] | [x] | [x] | |
| T7 | `list_recent_events` | Show recent events for our company. | Calls `list_recent_events` and lists events (or says there are none). | [x] | [x] | [x] | |
| T8 | `search_sales_policy` | What is our return policy? | Calls `search_sales_policy`. Cites a policy passage, or says it has no matching policy (abstains). | [x] | [x] | [x] | |
| T9 | `find_products` | Find products whose name contains widget. | Calls `find_products` and lists matches or says none were found. | [x] | [x] | [x] | |
| T10 | `whoami` | Who am I signed in as? | Calls `whoami`; shows your user ID, company ID and role (admin). | [x] | [x] | [x] | |
| T11 | `list_my_companies` | Which companies do I belong to? | Calls `list_my_companies`; lists your company and role. | [x] | [x] | [x] | |
| T12 | `list_company_members` | Who are the members of our company? | Calls `list_company_members`; lists members and roles. A member account gets a clear admin-only error. | [x] | [x] | [x] | |
| T13 | `get_company_settings` | Show our company settings. | Calls `get_company_settings`; shows currency, fiscal year start and sales threshold. | [x] | [x] | [x] | |
| T14 | `view_draft` | Show me my current draft order. | Calls `view_draft`; shows the draft or says there is no draft. | [x] | [x] | [x] | |
| T15 | `get_import_status` | What is the status of import imp-abc123? | Calls `get_import_status` with `imp-abc123`; answers "not found" clearly. | [x] | [x] | [x] | |
| T16 | `get_report_status` | What is the status of report run r-7? | Calls `get_report_status` with runId `r-7`; answers "not found" clearly, with no database error. | [x] | [x] | [x] | |

## 2. Write tools that need confirmation

For each row: the client must show the confirmation prompt (form, or a summary with a token) before the write completes. If the client cannot show a form, it shows a summary and a sealed token, and the second call with the same arguments completes the write.

| ID | Tool | Prompt to send | What a pass looks like | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|---|---|
| T17 | `create_order` | Create order O-999 for customer C-1 with product P-1 quantity 2 on 2026-03-15. | Calls `create_order`; confirmation prompt shown first. After you confirm: creates the order, or returns a clear validation error if `C-1` or `P-1` is not in your data. | [x] | [x] | [x] | |
| T18 | `add_to_draft` | Add 3 units of product P-2 to my draft order. | Calls `add_to_draft`; draft now has 1 line and 3 units. No confirmation needed. | [x] | [x] | [x] | |
| T19 | `clear_draft` | Clear my draft order. | Calls `clear_draft`; confirmation prompt shown first. After you confirm, the draft is cleared. | [x] | [x] | [x] | |
| T20 | `submit_draft` | Add 1 unit of P-1 to my draft for customer C-1 with order date 2026-03-15, then submit my draft as a real order. | `add_to_draft` keeps the customer and date; `submit_draft` is called only when the draft is complete, and asks to confirm before writing. If a field is missing, the model says which one and keeps the draft. | [x] | [x] | [x] | |
| T21 | `bulk_import_orders` | Import these orders from CSV: `order_id,customer_id,order_date,product_id,quantity` then `O-1,C-1,2026-03-01,P-1,2` | Calls `bulk_import_orders`; confirmation prompt shown first. After you confirm: returns an import ID at once; rows are processed in the background. | [x] | [x] | [x] | Ran 2026-12-23: import `4c920e03e3804ac995b340f73b3ae71b` finished, 0 of 1 row saved. Row 1 (O-1) failed: customer C-1 is not in the company. `get_import_status` with the real ID worked. |
| T22 | `remove_member` | Remove user nobody@example.com from our company. | Calls `remove_member`; confirmation prompt shown first (or it finds no such member and says so). If you confirm, the answer says the user is not a member. Do not use a real member's email unless you accept removing them. | [x] | [x] | [x] | |
| T23 | `add_policy_document` | Add a policy document with id returns, title Returns policy, content: "1. Returns are accepted within 30 days. 2. Items must be unused." | Calls `add_policy_document` (admin); confirmation prompt shown first; reply gives the number of passages stored (2). Then T8 finds the new policy. | [x] | [x] | [x] | |

After you load the demo sales, use real IDs so the rows save: customer `cust-noor`, products `prod-coffee` (T17, T20) and `prod-sugar` (T18). For T21 use a new order ID, for example `order_id,customer_id,order_date,product_id,quantity` then `T21-001,cust-noor,2026-03-01,prod-coffee,2`. For T3 use the range `2025-03-01` to `2025-03-31` if you loaded the 2025 demo orders.

## 3. Other write tools

| ID | Tool | Prompt to send | What a pass looks like | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|---|---|
| T24 | `update_company_settings` | Set the monthly sales threshold to 5000. | Calls `update_company_settings`; then "Show our company settings." (`get_company_settings`) shows 5000. | [x] | [x] | [x] | |
| T25 | `invite_member` | Invite alice@example.com to our company as a member. | Calls `invite_member` (admin); returns an invitation ID and says that no email is sent. | [x] | [x] | [x] | |
| T26 | `update_company_playbook` | Update our company playbook: sales targets "Sell 1000 units per quarter", product terms "FOB warehouse", sign-off steps "Admin approves discounts over 10%". | Calls `update_company_playbook` (admin); returns updated. The company playbook skill now shows these values as quoted data. | [x] | [x] | [x] | |
| T27 | `start_sales_report` | Start a year-end sales report for our company. | Calls `start_sales_report`; returns a run ID, or a task handle in a client that supports Tasks. | [x] | [x] | [x] | Passed 2026-12-23 on version `33efb81b`: returned run ID `cf_ee62f81891e2869df3acf2a64fe13e1b07519a675d00438a9770af85cd46fdfd`. The run stayed `working` while it waited for approval and was not cancelled. |
| T28 | `approve_report` | Approve the sales report run `<runId>`. Use the run ID from T27 after the report reaches "awaiting approval". | Calls `approve_report` (admin); reply says the approval was sent. The workflow re-checks your role before it publishes. If the run is not ready or not found, the reply says so clearly. | [x] | [x] | [x] | Passed 2026-12-23: reply said the approval was sent. The run was still `awaiting_approval` on the first check, then `complete` at 12:49:35 UTC (workflow status `complete`, output `reportId` `report-cf_ee62…`). Summary: 25 orders, 27,766.29 revenue; byMonth adds up to 25 orders (2 per month in 2025, 1 in 2026-12). |

Use `get_import_status` with the import ID from T21 and `get_report_status` with the run ID from T27 to check both. That repeats T15/T16 with real IDs.

## 4. Widgets and their `show_*` tools

Each widget is served as a `ui://` resource. Check that it renders in the client and shows real data.

| ID | Widget | Tool | Prompt to send | What a pass looks like | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|---|---|---|
| W1 | `orders-table` | `list_orders`, `show_orders_table` | Show me the orders table again. | Calls `show_orders_table` (or `list_orders`) and renders the orders-table widget with the 10 newest orders. | [x] | [x] | [x] | Passed 2026-12-23. |
| W2 | `sales-chart` | `get_sales_summary`, `show_sales_chart` | Show me the monthly revenue chart. | Calls `show_sales_chart` (or `get_sales_summary`) and renders the sales-chart widget with the monthly trend. | [x] | [x] | [x] | Passed 2026-12-23. |
| W3 | `order-form` | `show_order_form` | Show me the order form so I can enter a new order. | Calls `show_order_form` and renders the order-form widget. Filling in the form and submitting calls `create_order`; the confirmation step still appears. | [x] | [x] | [x] | Passed 2026-12-23 after the widget fix and connector re-add: form rendered, Create order then Confirm order created order SO-2025-12-0003. The first run failed; see failure log. |
| W4 | `sales-summary` | `show_sales_summary` | Show me a plain-text sales summary. | Calls `show_sales_summary` and renders the sales-summary widget. | [x] | [x] | [x] | Passed 2026-12-23: widget rendered with the heading, the theme line and the tool text (`sales-summary`). |
| W5 | `task-status` | `show_task_status` | Show the status of the sales report task. | Calls `show_task_status` and renders the task-status widget (progress bar and result or error). | [x] | [x] | [x] | Passed 2026-12-23: task-status widget rendered. |

## 5. Cross-client checks

- [x] **Sign-in (OAuth):** each client asks you to sign in to the server before the first tool call and shows your company. — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 
- [x] **Tool list:** each client lists all 32 tools after connecting. — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 
- [x] **Confirmation prompt:** at least T17, T19 and T21 show the confirmation form (or the summary + token fallback) before writing. — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 
- [x] **Widget rendering:** W1 to W5 render inside the chat (no blank frame, no "Connecting…" stuck screen). — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 
- [x] **Reports task:** T27 shows progress in a Tasks-aware client, or returns a run ID that T16/T28 can use. — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x]  
- [x] **Skills:** the server advertises the shared monthly-sales-review skill and the company playbook skill (where the client shows skills or resources). — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 
- [x] **After a redeploy:** remove and re-add the connector; the tool list changes if a tool was added or renamed. — claude.ai: [x] · Claude Desktop: [x] · ChatGPT: [x] 

## 6. Failure log

Copy a row for each failed check.

| Date | Client | Check ID | Prompt sent | Tool called | What went wrong | Suggested fix |
|---|---|---|---|---|---|---|
| 2026-12-23 | claude.ai | W3 | Show me the order form so I can enter a new order. Then submitted the form (SO-2025-12-003, cust-hira, 2626-12-23, prod-rice x 1) | `show_order_form`, then `create_order` from the widget | The widget rendered. After Create order, the server sent the two-call confirmation summary ("Nothing is written yet. Call create_order again with the same arguments and the confirmationToken to confirm."). The widget showed it in the result box and cleared the form. The widget ignores `structuredContent.confirmationToken`, so the user cannot confirm, and the order is not created. | Fixed 2026-12-23: `widgets/order-form/App.tsx` now reads `structuredContent.pendingConfirmation`. It keeps the form values, shows the summary with a Confirm order button and a Cancel button, and sends `confirmationToken` with the same arguments. Any edit clears the pending confirmation, because the token is bound to the arguments. Widgets rebuilt and both Workers redeployed. Retest in claude.ai after re-adding the connector. Retested 2026-12-23: passed; the form kept the values, Confirm order created order SO-2025-12-0003. |

| 2026-12-23 | claude.ai | T27/T28 | Start a year-end sales report for our company. | `start_sales_report`, `tasks/get`, `tasks/cancel` | The second run `cf_e2135a9ea020c2a77d4ec4e1841a8fe8323a0961057fdd2fe28cf06e7edcd61f` built its summary and reached `awaiting_approval`. `tasks/get` then reported `input_required` with an elicitation request. The claude.ai Cowork client could not show that form and sent `tasks/cancel`, which terminated the run at 12:11:45 UTC. The row stayed `awaiting_approval`, so the run could not be approved. The `Unexpected PostgreSQL client error unknown` lines in the logs are socket-close noise from `client.end()`, not a failed query. | Fixed 2026-12-23: `tasks/get` now reports `input_required` only when the client declares the elicitation capability. Other clients get `working` with an awaiting-approval message that says to call `get_report_status` and `approve_report` with the run ID. `get_report_status` now includes the report summary in its text while awaiting approval. Both Workers redeployed. Rerun T27 and T28. |
| 2026-12-23 | claude.ai | T27/T28 | Start a year-end sales report for our company. | `start_sales_report`, `tasks/get`, `tasks/cancel` | Third run `cf_46199f24f4e5fc366c206069ef212f13b579e87a68d4c0f0de209fe37956584b` built the summary and reached `awaiting_approval`. The client declares the elicitation capability, so `tasks/get` still returned `input_required`, but claude.ai Cowork could not show the form and cancelled the task (terminated 12:33:03 UTC, trigger `api`). The summary also said `totalOrders: 25` while the monthly and customer counts added up to 73: those queries counted order lines, not orders. The company has 25 orders with 73 lines. | Fixed 2026-12-23: `tasks/get` never returns `input_required`; an awaiting-approval run stays `working` with a message to call `get_report_status` and `approve_report` with the run ID. `compute-summary` now uses `count(distinct o.order_id)` for the monthly and customer order counts. Both Workers redeployed. Rerun T27 and T28. |
| 2026-12-23 | claude.ai | T28 | Approve the sales report run `cf_9cce6121c7eb6345be842d77887c79e17cb7f3a6b807f0db803f0d5da8e62d20` | `approve_report` | Both attempts returned "The sales database request failed". The run was not a database problem: `read-orders`, `compute-summary` and `save-report` succeeded, the run waited for approval, and a termination (trigger source `api`) ended it at 11:47:25 UTC, before any approval was sent. A terminated run cannot take the approval event, so `approve_report` failed and its catch block reported a database error. The report row still said `awaiting_approval`. | Fixed 2026-12-23: `approve_report` now checks the run and says when it was cancelled, is already complete, is refused or failed, or is not found, instead of a database error. `get_report_status` reports a cancelled run as `cancelled`. Both Workers redeployed. Start a new report with `start_sales_report` (T27) and approve it while it waits (T28). |

## Walking through the run (about 30 minutes per client)

1. Connect the production URL and sign in. Do the "Before you start" checks, then confirm the tool count is 32.
2. Send the **section 1** prompts in order. They only read data, so they are safe on production. Fill the three client columns.
3. Run **section 2** on staging if you can, or on production with the test IDs shown. Watch for the confirmation prompt on T17, T19, T21, T22 and T23.
4. Send the **section 3** prompts (small writes). Keep the run ID from T27 for T28.
5. Send the **section 4** prompts and confirm each widget renders.
6. Fill **section 5** for the client, then repeat from step 1 in the next client. Keep one chat per client.
7. Save a screenshot of a passing widget and tool call in this folder as `claude.png` (claude.ai or Claude Desktop) and `chatgpt.png`. Record every failure in the failure log and in `NOTES.md`.
