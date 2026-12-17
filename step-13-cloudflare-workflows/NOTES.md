# Step 13 notes: Durable Jobs with Cloudflare Workflows

Live server: https://learn-mcp-step-13.osqazi.workers.dev/mcp

Route: Semester edition
Hours: in class 3 · at home 8 · total 11

## What I built and how to run it

A `generate_sales_report` Cloudflare Workflow that reads a year of orders from Neon in pages, computes totals by month, product and customer, saves the report to a `reports` table, waits for a manager's approval, and publishes on approval. Three MCP tools drive it: `start_sales_report` (returns a run ID at once), `get_report_status` (current step, errors, and the finished report), and `approve_report` (admin only, sends the approval event). Every step is idempotent and every run carries the step-7 tenant envelope, so a user can only see and approve their own company's runs.

Run locally: `npm run dev` then open the MCP Inspector at `http://localhost:8787/mcp`.
Deploy: `npm run deploy -- --secrets-file .secrets/secrets.txt`.

## My decisions

- Reused step 12's Hyperdrive IDs because the account already had 10 Hyperdrives (the limit). Did not delete older ones, so earlier steps keep working.
- Reused step 12's Neon branch (no Neon API key or branch tooling available); applied migration `0010_sales_reports.sql` to it.
- Created a dedicated KV namespace, D1 database, queue and dead-letter queue for this step, so it never shares messages with other steps.
- Renamed the Workflow export to `GenerateSalesReport` so the class name, the config `exportName` and the Worker binding all agree.
- Switched the Workflow SQL from `staging.orders`/`staging.order_items` to the real public tables `orders`/`order_items`.
- Made `get_report_status` prefer the report row's status (`awaiting_approval`/`completed`/`refused`) over the raw instance status, and set `current_step = 'awaiting_approval'` after `save-report`, so clients can tell approval is needed.
- Checked membership in D1 (where the `member` table lives) during `publish`, not in Neon. The first deploy queried Neon and failed with "relation member does not exist"; the fix moved that check to D1.
- Terminated the failed run `cf_6603...` and retried with a fresh run, which completed end to end.

## Practice

Practice: 1 C, 2 B, 3 A, 4 D, 5 B, 6 B, 7 A, 8 C, 9 D, 10 C, 11 C, 12 A, 13 D, 14 B, 15 D

## Reflection

- What I learned: Durable execution saves each finished step's result, so a run survives a redeploy and picks up where it left off; a Workflow can wait for an outside event with `step.waitForEvent` without using CPU; and authority must be re-checked at the moment of the consequential action, not only when the work began.
- What was hard and how I got past it: The publish step failed because I queried the `member` table in Neon, but membership lives in D1; I fixed it by moving that check to D1 and re-running. I also hit the Hyperdrive limit and reused step 12's IDs instead of creating new ones.
- What I will learn next on my own: How to expose this same Workflow through the MCP Tasks extension (step 14) with progress and cancellation, and how to send events on completion (step 15).