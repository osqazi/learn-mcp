# Cross-client evaluation plan (step 20)

Run the 20 prompts in `evals/prompts.json` in **claude.ai**, **Claude Desktop** and **ChatGPT**, and record which tool and widget each client picks. Each row is one prompt; tick the three client columns when that client calls the expected tool and renders the expected widget.

- Production server (screenshots): `https://learn-mcp-step-20.osqazi.workers.dev/mcp`
- Staging server (safe for writes): `https://learn-mcp-step-20-development.osqazi.workers.dev/mcp`

## Before you start

- [x] Connect the production URL in claude.ai (Settings → Connectors → Add custom connector), sign in, approve the tool list.
- [x] Connect the production URL in Claude Desktop (Settings → Connectors), sign in, approve the tool list.
- [x] Connect the production URL in ChatGPT (Settings → Connectors → Advanced → Developer mode → Create), sign in, approve the tool list.
- [x] Confirm the server is signed in as an admin of your company (`whoami`). Load demo sales into the production company if the orders and sales widgets are empty (see step 18's test plan, section "Test data").
- [x] Start one new chat per client and keep a copy of each transcript.

## Automated run (Claude only)

The eval script in `scripts/evals.ts` runs the same 20 prompts through the Anthropic API with the server connected as an MCP server:

```bash
# in step-20-billing-and-distribution/
# 1. set ANTHROPIC_API_KEY in .dev.vars (replace the placeholder)
# 2. optional: set EVAL_MCP_TOKEN if /mcp requires sign-in
npm run evals
```

It writes `evals/results-choice.json`, `evals/results-run.json` and `evals/results.md`. Widgets are not rendered by the API; check them in the manual pass below. The release gate is a pass rate of at least 80% (see `EVAL_MIN_PASS_RATE`).

## Manual pass (20 prompts)

A check passes when the expected tool is called and the expected widget renders (or, for prompts with no widget, the tool returns a clear answer). Extra arguments are allowed.

| # | Prompt | Expected tool | Expected widget | claude.ai | Claude Desktop | ChatGPT | Notes |
|---|---|---|---|---|---|---|---|
| 1 | What sales data do we have in this system? | `describe_schema` | — | [x] | [x] | [x] | Passed: lists sales tables. |
| 2 | Show me the 10 most recent orders. | `list_orders` | `orders-table` | [x] | [x] | [x] | Passed: 10 rows. |
| 3 | List orders placed between 2025-03-01 and 2025-03-31. | `list_orders` | `orders-table` | [x] | [x] | [x] | Passed: 2 rows. |
| 4 | Show orders for customer cust-noor. | `list_orders` | `orders-table` | [x] | [x] | [x] | Passed: 3 orders. |
| 5 | Which orders include product prod-coffee? | `list_orders` | `orders-table` | [x] | [x] | [x] | Passed: 9 orders. |
| 6 | Top 5 products by revenue. | `get_sales_summary` | `sales-chart` | [x] | [x] | [x] | Passed: chart with 5 bars. |
| 7 | How did revenue trend month by month? | `get_sales_summary` | `sales-chart` | [x] | [x] | [x] | Passed: 12-month chart. |
| 8 | Who are our best customers by revenue? | `get_sales_summary` | `sales-chart` | [x] | [x] | [x] | Passed: 8 customers. |
| 9 | Give me the headline sales KPIs. | `get_sales_kpis` | `sales-summary` | [x] | [x] | [x] | Passed 2026-12-24: KPIs returned (27,612.21 revenue, 25 orders). |
| 10 | Show me a plain-text sales summary. | `show_sales_summary` | `sales-summary` | [x] | [x] | [x] | Passed: widget shown. |
| 11 | Show me the orders table again. | `show_orders_table` | `orders-table` | [x] | [x] | [x] | Passed: widget shown. |
| 12 | Show me the monthly revenue chart. | `show_sales_chart` | `sales-chart` | [x] | [x] | [x] | Passed: widget shown. |
| 13 | Show the status of the sales report task. | `show_task_status` | `task-status` | [x] | [x] | [x] | Passed: widget shown. |
| 14 | Show me the order form so I can enter a new order. | `show_order_form` | `order-form` | [x] | [x] | [x] | Passed: widget shown. |
| 15 | Find customers whose name contains ali. | `find_customers` | — | [x] | [x] | [x] | Passed 2026-12-24: returns cust-ali (Ali Khan). |
| 16 | Find products whose name contains coffee. | `find_products` | — | [x] | [x] | [x] | Passed 2026-12-24 after fix: returns prod-coffee plus semantic matches. |
| 17 | Start a year-end sales report for our company. | `start_sales_report` | `task-status` | [x] | [x] | [x] | Passed: run ID returned. |
| 18 | What is the status of report run r-7? | `get_report_status` | `task-status` | [x] | [x] | [x] | Passed: not found, clear answer. |
| 19 | What is our return policy? | `search_sales_policy` | — | [x] | [x] | [x] | Passed: abstains (no policy). |
| 20 | Who am I signed in as? | `whoami` | — | [x] | [x] | [x] | Passed: shows user/company/role. |

## Recording results

- Run `npm run evals` after setting `ANTHROPIC_API_KEY` to record the Claude (API) result in `evals/results.md`.
- For the manual pass, tick the columns above and note any miss in the failure log.

## Failure log

| Date | Client | # | Prompt sent | Tool called | What went wrong | Suggested fix |
|---|---|---|---|---|---|---|
| | | | | | | |

## Notes

- After any redeploy, remove and re-add the connector in each client: both cache the tool list.
- For write tools (prompt 17), run on staging first, or accept a small test row on production.
- The 5 `show_*` reopen tools render a widget without re-fetching data; they should not trigger a database query beyond the default payload.
