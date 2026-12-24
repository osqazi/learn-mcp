Live /mcp URL: https://learn-mcp-step-11.osqazi.workers.dev/mcp

## What I built

Step 11 adds per-user state to the server with one Cloudflare Durable Object class, `UserState`. Each signed-in user gets one object. The object holds a draft order and a rate-limit list for that user.

- **Draft order tools:** `add_to_draft`, `view_draft`, `clear_draft` and `submit_draft`. A rep builds an order over several messages. The draft keeps its own order ID from the start, `draft-<uuid>`. `submit_draft` validates the draft, writes the order to Neon with the existing order code, then clears the draft. A retried submit sees that the order ID already exists, so it does not create the order twice.
- **Rate limit:** every write tool checks the limit first. The limit is 20 write calls per user per 60 seconds. It is a sliding window of call times. A blocked call is not added to the list. The error says the limit, that nothing changed, and when to try again.
- **Alarm:** the object sets an alarm for 24 hours after the last draft change. The alarm clears a draft that is still older than 24 hours, and it checks the time again when it runs.
- **Naming:** the object name comes only from the verified sign-in. It uses the tenant helper to build `org:<orgId>:user:<userId>`. No tool takes a company or user ID as input.

## Choices

- The `/mcp` handler is still Cloudflare's stateless `createMcpHandler`. The Durable Object holds the user's data behind the verified user ID. It is not one object per MCP session.
- Drafts and rate counts stay out of Neon, because they are short-lived and must be exact per user. Orders stay in Neon, because they are business records under row-level security.
- Rate counts are kept in the object's storage, so a restart of the object does not reset them.

## How to run it

Run these from inside `step-11-durable-objects/`:

```bash
npm install
npm test          # tests, in the Workers runtime
npm run dev       # local Worker with cf dev
npm run deploy    # build widgets, then cf deploy
```

- `npm test` runs 71 tests in 9 files. They include two tests with truly simultaneous calls: 30 parallel `noteWrite()` calls and 30 parallel `add_to_draft` calls over `/mcp`. Both show exactly 20 allowed and 10 blocked.
- The cross-tenant suite (`test/tenant.test.ts`) checks that tenant data stays apart. Two users with the same user ID in different companies get different objects, because the name includes the company.
- Local secrets live in `.dev.vars`, which is ignored by git. Copy `.dev.vars.example` to start.

## Testing in Claude and ChatGPT

- In Claude, a draft order was built over several messages with `add_to_draft` and checked with `view_draft`, then submitted with `submit_draft` and cleared. See `claude1.png` to `claude4.png` and `claude.png`.
- In Claude, 40 `add_to_draft` calls in one turn gave 20 successes and 20 "Too many write calls" errors. See `claude5.png`.
- In ChatGPT, 40 parallel `add_to_draft` calls returned 31 successes and 9 "Too many write calls" errors. See `chatgpt.png`.

## Reflection

- I learned how one Durable Object per signed-in user keeps a draft order and a rate-limit count strongly consistent across tool calls, while the `/mcp` handler stays stateless. I also learned why the object name must come from the verified company and user, never from tool input.
- The hardest part was getting the data and the limit to show the right behavior. At first `find_products` returned no products, because the seeded products had no descriptions or embeddings; copying the descriptions and running `npm run embed` fixed it. The rate limit also did not trigger at first, because the client ran the parallel calls slowly and the window refilled. I got past that by asking for 40 calls in one turn and by adding a unit test with truly simultaneous calls.
- Next I will learn how Cloudflare Queues handle background work with at-least-once delivery, idempotent consumers and a dead-letter queue.

## Retired after grading (2026-12-21)

The step-11 Hyperdrive configs (`learn-mcp-step-11` and `learn-mcp-step-11-enterprise`) were deleted to free slots for step 18 on the free plan. Its Neon data stays. Its `/mcp` URL stops working after its Worker is retired. The tag and code stay in the fork.
