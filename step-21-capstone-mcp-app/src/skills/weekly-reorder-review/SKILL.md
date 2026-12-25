---
name: weekly-reorder-review
description: "Review low stock for the signed-in company, propose purchase orders for products at or below reorder level, and explain the reasoning. Use when the user asks for a weekly stock check, reorder review, or what to buy."
---

# Weekly reorder review

## When to use

Use this skill when the user asks for a weekly stock check, a reorder review, or "what should we buy this week".

## Tool selection

- `get_low_stock_items` to find products at or below reorder level.
- `get_stock_summary` for overall stock KPIs.
- `list_suppliers` and `get_supplier` to pick suppliers.
- `create_purchase_order` to draft a purchase order (manager approval may be needed).
- `get_company_settings` for currency and reorder threshold.

## Steps

1. Get the company settings with `get_company_settings`.
2. Get low-stock items with `get_low_stock_items`.
3. Get the stock summary with `get_stock_summary`.
4. For each low-stock product, propose a quantity (reorder level + buffer) and a supplier.
5. Show the `stock-table` widget with current stock and the `kpi-dashboard` widget with KPIs.
6. If the user wants to order, create a draft purchase order with `create_purchase_order`.
7. Summarize: how many products are low, proposed orders, and total estimated cost.

## Rules

- Never pass a company or user ID; the server scopes all data to the signed-in company.
- If there are no low-stock items, say so plainly.
- Ask before creating any purchase order.
