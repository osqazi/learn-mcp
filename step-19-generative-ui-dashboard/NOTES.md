# Step 19 notes: Generative UI: An Intent-Driven Sales Dashboard

Live server: https://learn-mcp-step-19.osqazi.workers.dev/mcp
Route: On my own
Hours: in class 0 · at home 6 · total 6

## What I built and how to run it

I turned the sales server into an intent-driven dashboard. The model picks from a small library of approved widgets (orders table, sales chart, sales summary, order form, task status) and fills them with live Neon data, instead of the user navigating a fixed dashboard. I added a shared widget library under `widgets/_shared/`, refactored all five widgets to use it, added the missing `find_customers` and `get_sales_kpis` tools, wired the `task-status` widget to the report tools through `_meta`, and let widgets report filter and state changes back to the model with `app.updateModelContext`. The skill `monthly-sales-review` now maps ten intents to the tools and widgets each one needs.

Run it locally with `npm run dev` and test the `/mcp` endpoint with the MCP Inspector. Deploy with `npm run deploy:dev` or `npm run deploy:prod`. Run `npm run evals` for the 20-prompt evaluation.

## My decisions

- I chose text/ILIKE search for customers (`find_customers`) instead of embeddings, because only products carry `description_embedding`. This keeps customer search cheap and exact.
- I kept the standard MCP Apps APIs only, so the same widgets render in Claude and ChatGPT.
- I added model-context reporting to the orders table, sales chart and sales summary widgets, but not to every widget, to keep the change small and tenant-safe.
- I reverted an early model-context edit in `sales-chart` that referenced `rows` before it was declared, then re-added it after the declaration.

## Where generative UI worked well

- Intent drove the screen end to end. All 20 evaluation prompts produced the right tool and widget in claude.ai, Claude Desktop and ChatGPT, including multi-part requests like "top 5 products" plus a trend chart.
- Reopen tools (`show_orders_table`, `show_sales_chart`, `show_sales_summary`, `show_order_form`, `show_task_status`) let the model bring a widget back without re-fetching data, which kept follow-up turns fast.
- Composing approved parts kept the screen safe. The model only chose from a fixed library and never wrote HTML, while the server still enforced tenant scoping and role checks.
- Reporting widget state back to the model with `updateModelContext` made follow-ups like "why did it drop?" answer the filter the user actually had on screen.
- The shared widget library (`widgets/_shared/`) kept theming, parsing and components consistent across all five widgets, so a fix landed once.

## Where a fixed UI would have been better

- Repeated, known tasks such as order entry. A clerk enters the same fields hundreds of times a day; a fixed form with keyboard shortcuts is faster and more predictable than a regenerated one.
- Screens that must look identical every time, such as a compliance or audit view, where any variation is a risk rather than a feature.
- Very dense screens with many linked filters, where a hand-tuned layout beats a composed one.
- Any case where an unusual phrasing could make the model pick the wrong widget; fixed navigation removes that guesswork.
- Any environment without a model in the loop at all, where a fixed dashboard is the only option.

## Practice

Practice: 1 C, 2 D, 3 A, 4 D, 5 C, 6 B, 7 A, 8 B, 9 D, 10 A, 11 C, 12 A, 13 D, 14 B, 15 B

## Reflection

- What I learned: how to build a composable widget library the model can choose from, map ten intents to tools, skills and widgets through a skill, wire widgets to background work through `_meta`, and keep generative UI safe, tenant-scoped and evaluable. I also learned to treat tool names and descriptions as prompts, and to measure the result with 20 real prompts across three clients.
- What was hard, and how I got past it: two real bugs surfaced during testing. `find_products` returned nothing because its SQL required `description_embedding IS NOT NULL` while production products had no embeddings; I removed that filter, made the query survive a missing embedding, and embedded all 9 products. The `sales-chart` model-context edit also hit a temporal dead zone; I moved it after the declaration. I re-ran the build, typecheck, tests and architecture check after each change until they passed.
- What I will learn next on my own: how billing and distribution work for an MCP app (step 20), how to price and list this dashboard for real clients, and how to turn the cross-client eval habit into a release gate for every change.
