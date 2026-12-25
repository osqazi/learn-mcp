# Security: Stockroom Inventory

## Threat model

Each risk has a test. Tests live in `test/security.test.ts` and the per-step suites.

| # | Risk | Mitigation | Test |
|---|------|------------|------|
| 1 | Cross-tenant data leak: one company reads another's rows | Row-level security on every business table; `org_id` from verified token only; `set_config('app.tenant_id', ...)` per transaction | `test/tenant-isolation.test.ts` |
| 2 | Company or user ID accepted as tool input | No tool schema accepts `orgId`/`userId`; tenant resolved from token in `tenant.ts` | `test/tenant-isolation.test.ts` |
| 3 | Removed or demoted user keeps access | Membership and role re-checked on every request in `resolveTenant` | `test/security.test.ts` (role gate) |
| 4 | SQL injection through tool args | Parameterised queries only; Zod length limits; no string interpolation of user input into SQL | `test/security.test.ts` |
| 5 | Secret leakage in logs | Logs carry only tool name, orgId, userId, duration, result; no args, tokens or connection strings | code review |
| 6 | Destructive action without confirmation | Elicitation `requestState` sealed by HMAC and bound to company, user, tool, args, expiry; two-call fallback | `src/confirm.ts` |
| 7 | Rate-limit bypass / abuse | Per-user Durable Object rate limit (20 writes/min) checked before every write | `test/user-state.test.ts` |
| 8 | Plan-limit bypass | `planGate` runs on every tool except `get_my_plan` and `upgrade_plan` | `test/company-usage.test.ts` |
| 9 | Webhook spoofing (Stripe) | `verifyStripeSignature` checks the HMAC over the raw body before applying the event | `src/billing.ts` |
| 10 | Replay of a Stripe event | Event ID stored; duplicate events are ignored | `src/billing.ts` |
| 11 | Widget XSS / data exfiltration | Widgets run in a sandboxed iframe; only standard MCP Apps APIs; no `window.openai` | code review |
| 12 | Cross-tenant cache leak | KV keys start with `org:<orgId>:` via `tenantKey`; skills cache uses `cacheScope: "private"` | `test/security.test.ts` |

## Rules for changes

- Never change a security rule and the code it governs in the same change.
- Never log a secret, token, connection string or raw user input.
- Never accept a company or user ID as a tool argument.
- Run `npm test` and the architecture check before every commit.
PY