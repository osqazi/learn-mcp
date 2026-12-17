---
name: monthly-sales-review
description: "Prepare a monthly sales review for the signed-in company: pull revenue trends, top products and customers, and recent orders; choose the right widgets; and write a short narrative summary with recommendations. Use when the user asks for a monthly review, a sales recap, or how a month went."
---

# Monthly sales review

## When to use

Use this skill when the user asks for a monthly sales review, a sales recap, or "how did we do this month/quarter". It orchestrates several tools to gather data, render charts, and write a short narrative.

## Tool selection

- `get_sales_summary` with `groupBy: month` for the revenue trend; `product` for best sellers; `customer` for key accounts.
- `list_orders` for recent, concrete order activity and pagination.
- `show_sales-chart` and `show_orders-table` to reopen a widget view; do not re-fetch data just to redraw.

## Steps

1. Confirm the period. If the user did not name a month or date range, ask for it before querying.
2. Pull the revenue trend with `get_sales_summary` grouped by `month` (limit 12).
3. Pull the top products with `get_sales_summary` grouped by `product` (limit 10).
4. Pull the top customers with `get_sales_summary` grouped by `customer` (limit 10).
5. Pull recent orders with `list_orders` (limit 20, no filters) to ground the narrative in concrete activity. Page further only if the user asks.
6. Render the `SalesChart` widget for the monthly trend and the `OrdersTable` widget for recent orders. Reopen a widget with `show_sales-chart` or `show_orders-table` only if the user wants to revisit it; do not re-fetch data just to redraw.
7. Write a short narrative summary (3-5 sentences): total revenue versus the prior month, the top product, the top customer, and any anomaly. Use the numbers returned by the tools, not estimates.
8. End with 2-3 concrete recommendations (for example, push a slow product, follow up with a top customer, or watch a declining month).

## Rules

- Every number in the summary must come from a tool result. Do not compute totals yourself.
- Never pass a company ID or SQL; the server scopes all data to the signed-in company.
- If a tool returns no rows, say so plainly instead of guessing.
- Keep the summary short. The user can ask for more detail.