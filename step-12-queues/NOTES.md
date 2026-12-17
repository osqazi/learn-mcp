Live /mcp URL: https://learn-mcp-step-12.osqazi.workers.dev/mcp

## What I built

Step 12 adds background bulk order imports to the server with Cloudflare Queues. A signed-in user can start an import from CSV text and get an import ID at once. The rows are checked and saved in the background, and the user can check the result with a status tool.

- **`bulk_import_orders` tool:** takes CSV text with the fixed header `order_id,customer_id,order_date,product_id,quantity`. Each row is one order with one product line. It checks the header and size limits (2,000 rows, 200,000 characters), records the import in Neon with status `queued`, and sends one queue message per batch of 50 rows. It returns `{ importId, totalRows, totalBatches, status }`.
- **Tenant envelope in every message:** each queue message carries `{ orgId, userId, requestId }` plus the import ID, batch number and raw row fields. The tool never takes a company ID; it comes from the verified sign-in token.
- **Queue consumer:** for each batch it re-checks the sender's current membership and role in D1. If the user was removed or no longer has a role that may import orders (`member` or `admin`), it marks the import `refused` with a reason and writes no rows. Otherwise it saves each row through the step 7 tenant router under row-level security, and records failed rows with a reason.
- **Idempotency:** the order insert and its `import_rows` record commit in the same transaction, keyed by `(org_id, import_id, row_no)`. A repeated delivery skips rows that are already recorded, so at-least-once delivery never creates a duplicate order. Per-row savepoints keep one failed row from aborting the batch.
- **Retry rules:** only temporary errors (D1, Neon, network, unexpected database errors) call `message.retry()`. Bad rows, malformed messages, missing or finished imports, and refused imports are acknowledged without a retry.
- **Dead-letter queue consumer:** when a batch fails 5 times, the message moves to the dead-letter queue. Its consumer marks those rows `failed` with a clear reason and finishes the import, so the user is not left waiting forever.
- **`get_import_status` tool:** reports rows saved, rows failed with row numbers and reasons, rows still pending, and whether the import is finished. It returns only the signed-in user's own imports in their own company. When more than 10 rows fail, it lists the first 10 and summarizes the rest by reason.
- **Migration:** `db/migrations/0009_order_imports.sql` adds `import_rows` and `imports` tables with row-level security and connector grants.

## Choices

- CSV rows travel as raw fields in the queue message. The consumer validates each row, so one bad row fails alone and does not reject the batch.
- The consumer counts saved and failed rows from `import_rows` each time it finishes a batch. This makes repeated deliveries safe and keeps counts exact.
- The queue and its dead-letter queue use step 12 names, so a later step can never take this step's messages.
- The deploy sets `BETTER_AUTH_SECRET` as a Worker secret; the value never appears in the repo or in logs.

## How to run it

Run these from inside `step-12-queues/`:

```bash
npm install
npm test          # tests, in the Workers runtime
npm run dev       # local Worker with cf dev
npm run deploy    # build widgets, then cf deploy
```

- `npm test` runs 73 tests in 10 files. The new `test/import-consumer.test.ts` covers authority at run time. It runs batch 1 while the user is a member, removes the user (and in a second test demotes the role), runs batch 2, and checks the import becomes `refused` with a reason and no rows are written. It uses a small in-memory fake for the Postgres side and the real local D1 for membership.
- Local secrets live in `.dev.vars`, which is ignored by git. Copy `.dev.vars.example` to start.
- Queue health after a deploy:

```bash
npx cf queues metrics get 8d06c01e03d343cca5f54e8771e19279   # learn-mcp-step-12-order-imports
npx cf queues metrics get 26d70df2721c419090fb334b2b86fd36   # learn-mcp-step-12-order-imports-dlq
```

## Testing in Claude and ChatGPT

- In Claude, I imported a CSV with 11 rows: 5 good and 6 deliberately bad. The import finished as `completed` with 5 rows saved and 6 failed. Each failed row came back with its row number and reason (bad date, unknown product, quantity 0, duplicate order ID, unknown customer, missing column). See `claude.png` and `claude2.png`.
- In ChatGPT, I ran the same import and status check until the import finished. See `chatgpt.png` and `chatgpt1.png` to `chatgpt4.png`.
- Both queue backlogs were 0 after the import: the main queue was drained, and no batch reached the dead-letter queue.

## Reflection

- I learned how Cloudflare Queues make a slow bulk import feel instant: the tool only validates the CSV, records the import and sends batches, while a consumer does the real work later. I also learned why at-least-once delivery means every consumer write must be idempotent, and why a dead-letter queue needs its own consumer so imports do not wait forever.
- The hardest part was trusting permissions in background work. The user can be removed or demoted after the tool call returns, so I had to re-check membership and role in D1 for every batch and stop the whole import with a clear `refused` status instead of writing rows. Proving it with a test meant faking the Postgres side while keeping the real D1 membership check, and that made the retry and refusal paths clear.
- Next I will learn how Cloudflare Workflows run a durable multi-step job with ordered steps, sleeps and per-step retries, and when to choose a Workflow instead of a Queue.
