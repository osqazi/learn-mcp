# Verification (step 18)

State verified on 2026-12-23: the working tree in `step-18-deploy-and-test/`, deployed as Worker `learn-mcp-step-18`, version `33efb81b-3e0e-4092-bd11-397b5e4b00de` (deployed 2026-12-23).

This file records what was checked, what failed and was fixed, and what the checks do not prove.

## Four levels of checking

| Level | What it checks | How it was checked | Result | Evidence |
|-------|----------------|--------------------|--------|----------|
| 1. Static checks | Types and architecture rules hold | `npm run typecheck` (exit 0); `scripts/check-architecture.sh` (exit 0) | Pass | Terminal output |
| 2. Runtime tests | Tools, auth, tenants, queues, workflows, tasks, events and retrieval work in the Workers runtime | `npm test` in the Workers runtime with Cloudflare's Vitest plugin | Pass: 91 tests in 12 files | Terminal output |
| 3. Oracle | Tool results match expected values taken from the live database | `npx vitest run --config vitest.oracle.config.ts` (15 cases in `verification/oracle.md`) | Pass: all 15 cases match | `verification/oracle.md`, `verification/oracle.run.ts` |
| 4. Real client (browser) | Widgets render and get their tool result in claude.ai, Claude Desktop and ChatGPT | Manual pass in all three clients | Pass: 33 checks (T1–T28, W1–W5) in each client | `CROSS_CLIENT_TEST_PLAN.md`, `claude.png`, `chatgpt.png` |

## Cross-client result

All 33 checks (T1–T28 and W1–W5) passed in claude.ai, Claude Desktop and ChatGPT on version `33efb81b-3e0e-4092-bd11-397b5e4b00de`. See `CROSS_CLIENT_TEST_PLAN.md` run record.

## Failures found during verification and what was done

1. `verification/oracle.md` was missing from step 18, so the oracle test could not run. Copied from step 17 and re-run; all 15 cases passed. No expected values changed.
2. W3 (`order-form`) failed before the widget fix; fixed and retested (passed).
3. `tasks/get` no longer trusts declared client capabilities; awaiting-approval runs stay `working`. Fixed in `src/server.ts`.

## Practice rollback

On 2026-12-23, production was rolled back from `33efb81b-3e0e-4092-bd11-397b5e4b00de` to previous version `3a4ae579-2d1d-4166-8dea-bba94a71b307` using `cf workers deployments create`, then restored to `33efb81b-3e0e-4092-bd11-397b5e4b00de`. Both deployments returned success. No blocking issue observed.

## Cross-tenant suite

On 2026-12-23 the cross-tenant suite `test/tenancy/cross-tenant.test.ts` was run in the Workers runtime against the staging (development) environment: 19 tests passed (tenant resolution refusal, KV key scoping, injected company fields in tool args, admin-only tools, removal of membership, events not crossing companies, resources and prompts).

## What was not checked

- The CI workflow has not been observed running on GitHub (uncommitted/unpushed).
- Custom domain `mcpbootcamp.eu.org` is still pending approval; `workers.dev` is used.
- Screenshots for Claude Desktop were not saved separately.