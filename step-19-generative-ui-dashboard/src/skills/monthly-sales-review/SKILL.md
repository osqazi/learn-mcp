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
- `show_sales_chart`, `show_orders_table`, `show_sales_summary`, `show_task_status`, `show_order_form` to reopen a widget view; do not re-fetch data just to redraw.
- `answer_business_question` for a single named metric (monthly revenue, top products, etc.).
- `find_products` / `find_customers` to look up products or customers by meaning.
- `search_sales_policy` for any rule or policy question.

## Intent to widgets

Each example intent maps to the tools to call and the widgets to render. Call the tools first, then render the matching widgets with their results.

1. "How did we do last quarter?" → `get_sales_summary(groupBy: month, limit: 12)` + `list_orders(limit: 10)` → `sales-chart` + `orders-table` + `sales-summary`.
2. "Top products by revenue." → `get_sales_summary(groupBy: product, limit: 10)` → `sales-chart`.
3. "Best customers." → `get_sales_summary(groupBy: customer, limit: 10)` → `sales-chart`.
4. "Show recent orders." → `list_orders(limit: 10)` → `orders-table`.
5. "Orders for customer C-100 in March." → `list_orders(customerId, startDate, endDate)` → `orders-table`.
6. "What is our return policy?" → `search_sales_policy` → text only, no widget.
7. "Find a product for keeping vaccines cold." → `find_products` → text only, no widget.
8. "Create an order." → `show_order_form` → `order-form`.
9. "Start a year-end sales report." → `start_sales_report` → `task-status`; then `get_report_status` → `task-status`.
10. "Monthly sales review." → run steps 1-8 below → `sales-chart` + `orders-table` + `sales-summary`.

## Steps

1. Confirm the period. If the user did not name a month or date range, ask for it before querying.
2. Pull the revenue trend with `get_sales_summary` grouped by `month` (limit 12).
3. Pull the top products with `get_sales_summary` grouped by `product` (limit 10).
4. Pull the top customers with `get_sales_summary` grouped by `customer` (limit 10).
5. Pull recent orders with `list_orders` (limit 20, no filters) to ground the narrative in concrete activity. Page further only if the user asks.
6. Render the `SalesChart` widget for the monthly trend and the `OrdersTable` widget for recent orders. Reopen a widget with `show_sales_chart` or `show_orders_table` only if the user wants to revisit it; do not re-fetch data just to redraw.
7. Write a short narrative summary (3-5 sentences): total revenue versus the prior month, the top product, the top customer, and any anomaly. Use the numbers returned by the tools, not estimates.
8. End with 2-3 concrete recommendations (for example, push a slow product, follow up with a top customer, or watch a declining month).

## Rules

- Every number in the summary must come from a tool result. Do not compute totals yourself.
- Never pass a company ID or SQL; the server scopes all data to the signed-in company.
- If a tool returns no rows, say so plainly instead of guessing.
- Keep the summary short. The user can ask for more detail.