# Security: threat model and hardening (Step 17)

This file is the threat model Stockroom's customer security questionnaire asks for:
assets, attackers, entry points, the top risks, the fix for each, and the test that
proves the fix. Every risk below has a passing test in `test/` or a code check named
in the table.

## Assets

- Business data in Neon (orders, customers, products, company settings, policies).
- Auth data in D1 (users, sessions, OAuth clients, organizations, members).
- Per-user drafts in the `UserState` Durable Object.
- Company knowledge in KV (settings cache, threshold-sent flags, per-company skills).
- Secrets: `BETTER_AUTH_SECRET`, `CONFIRMATION_STATE_KEY`, Neon connection strings,
  Workers AI token, Hyperdrive bindings.
- The MCP server itself: its tools are the only way data leaves or changes.

## Attackers

- An unauthenticated stranger on the internet.
- A signed-in user of company A trying to read or change company B's data.
- A signed-in user whose role was removed or demoted since they connected.
- A client (or a model steered by injected text) replaying or tampering with a
  confirmation.
- An outsider who can write data the server later reads (CSV import row, product
  or customer name, note field, company settings text).
- An attacker who stole a token issued for a different service.

## Entry points

- `POST /mcp` (tools, resources, prompts) - OAuth-protected.
- `POST /api/auth/*` and the OAuth authorize/token endpoints.
- Queue consumers (`queue()`) for order imports and events.
- Workflow runs (`GenerateSalesReport`) and task polling/update (`tasks/get`,
  `tasks/cancel`, `tasks/update`).
- Durable Object RPCs reached only through the Worker.

## Top risks and fixes

| # | Risk | Fix | Test |
|---|------|-----|------|
| 1 | Token for another audience replayed at this server | `requireMcpAuth` checks issuer, audience (`.../mcp`), expiry; `resource` binding in the Better Auth MCP plugin | `test/auth.test.ts` (401 on bad/missing token) |
| 2 | Token passthrough to another service | Server calls Neon/Hyperdrive/D1 with its own bindings; no user token leaves the Worker | Code review (`grep` finds no forwarded Authorization header) |
| 3 | Cross-tenant read/write (guessed IDs, injected company names) | Tenant comes only from the verified token; no tool takes a company or user ID; strict schemas reject extra company fields; every Neon query is scoped by `org_id` and row-level security per transaction | `test/tenancy/cross-tenant.test.ts` (guessed IDs, injected company name/id, merged-company cases); `test/tenant.test.ts` |
| 4 | Stale authority in background work (removed or demoted user's job) | Import queue re-checks D1 membership and role before each batch; report Workflow re-checks the starter's membership before saving and re-checks the approver's admin role and starter's membership before publishing; `tasks/update` re-reads the current role from D1 before sending an approval; event publishing has no person behind it, so it runs as the least-privilege service identity `service:event-consumer` (role `service`) and writes an audit line | `test/import-consumer.test.ts` (removal and demotion mid-import); `test/tasks.test.ts` (removal before task approval) |
| 5 | Over-powerful tools / missing scopes | Each tool declares annotations; admin-only tools check `tenant.role === "admin"` and return 403 otherwise; read tools are read-only; destructive tools confirm before acting | `test/tenant.test.ts` (demoted admin); `test/tenancy/cross-tenant.test.ts` (member refused admin tool) |
| 6 | Destructive or irreversible action without approval | `create_order`, `clear_draft`, `submit_draft`, `bulk_import_orders`, `remove_member` and `add_policy_document` ask first with a form-mode elicitation in an `input_required` result (client types the order ID, document ID, email, `CLEAR`, or `IMPORT` to confirm), plus a two-call fallback for clients without elicitation: first call returns a summary and sealed `confirmationToken`, second call must send it back | `test/security.test.ts` (every destructive tool asks first; elicitation accept and wrong-text refusal) |
| 7 | Confirmation replay, tampering, expiry or cross-user/cross-company use | Tokens are sealed with MCP SDK v2 `createRequestStateCodec` (HMAC-SHA256, constant-time check, 300-second expiry). The codec binds the token to the verified company and user; the payload binds the tool and a SHA-256 digest of the action arguments. The `requestState.verify` hook checks `requestState` before the tool runs. Missing, changed, expired, tampered or other-user/other-company tokens are refused | `test/security.test.ts` (cross-user, cross-company, malformed, expired, tampered, changed arguments, missing state) |
| 8 | Unvalidated input | Zod 4 schemas with lengths, ranges, enums, formats and `.strict()`; server-side re-validation in the CSV import consumer | `test/tenant.test.ts` (schema checks); `test/security.test.ts` (strict schemas reject injected fields) |
| 9 | Prompt injection through data | Text from Neon, CSV imports, events and company settings is data: CSV fields are validated against strict patterns and injected instructions fail the row without a write; tool results and skills describe external text as data; widgets escape text | `test/import-consumer.test.ts` (injected instruction in a CSV customer or product field causes no order write) |
| 10 | Secret in code, logs or tool results | Secrets live only in `.dev.vars` (git-ignored) and Worker secrets; errors return generic messages; audit logs carry no secrets or full personal data; audit lines exist for `clear_draft`, `create_order`, `submit_draft`, `bulk_import_orders`, `remove_member`, `add_policy_document` and the event service | Code review and `grep`; `.gitignore` keeps `.dev.vars` out of git |
| 11 | Abuse / cost runaway | Per-user write rate limit (20 write calls per minute) via Durable Object; documented per-IP limits at the edge | `test/draft-tools.test.ts` and `test/user-state.test.ts` (rate limit) |
| 12 | Shared cache leaking across tenants | All KV keys and cache entries start with `org:<orgId>:`; skill results use `cacheScope: "private"` | `test/skills.test.ts` (cross-tenant cache); `test/tenancy/cross-tenant.test.ts` (KV keys) |

## Secrets and rotation

- `BETTER_AUTH_SECRET`: signs sessions and tokens. Rotate by generating a new
  value (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`),
  updating the Worker secret with `cf workers secrets update BETTER_AUTH_SECRET`,
  updating `.dev.vars`, and re-deploying. Old sessions become invalid.
- `CONFIRMATION_STATE_KEY`: seals confirmation state and `requestState`. Use a value
  of at least 32 bytes. Rotate the same way; in-flight confirmations become invalid
  and users confirm again.
- Neon `DATABASE_URL` (migration scripts only): rotate in Neon, update the
  git-ignored file, never commit.
- Workers AI token: rotate in the Cloudflare dashboard.

No secret is committed; only `.dev.vars.example` with placeholders is in git.

## Audit log

Tool calls are logged as one JSON line per call with `audit: true`, `tool`, `orgId`,
`userId`, `result` and `ts`. Destructive tools log after they complete, and the event
consumer logs `actor: "service:event-consumer"` for work with no person behind it. No
arguments, tokens, phone numbers or other personal data are logged.

## Elicitation and the two-call fallback

Clients that declare form elicitation support get an `input_required` result with a
form-mode elicitation that states exactly what will happen and asks the user to type
the order ID (or `CLEAR`, `IMPORT`, the document ID or the email) to confirm. The
sealed state travels in `requestState`, is verified by the configured
`ServerOptions.requestState.verify` hook before each retry, and is bound to the
company, user, tool and arguments.

Clients without elicitation get the two-call flow: the first call returns a summary
and a sealed `confirmationToken`, and the second call must send that token back in
the tool arguments. A token that is missing, malformed, expired, tampered, bound to
another company, user, tool or arguments, or replayed for another action is refused
with a clear error. Forms never ask for passwords, tokens or payment details.

## Tenant isolation summary

SECURITY.md covers cross-tenant attacks (guessed IDs, injected company names/IDs in
arguments, shared caches and KV keys) and stale authority in background work (a
removed or demoted user's job), each with a passing test:
`test/tenancy/cross-tenant.test.ts`, `test/tenant.test.ts`, `test/skills.test.ts`,
`test/import-consumer.test.ts` and `test/tasks.test.ts`. A cross-tenant leak fails the
step outright.
