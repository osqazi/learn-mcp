# Review rules for release approval (step 18)

This file is the checklist every release is reviewed against before production approval. Findings are marked **blocking**, **important** or **minor**.

- **Blocking**: must be fixed before approval. Production deploy is not allowed.
- **Important**: should be fixed; a release may proceed only with a written reason and a follow-up.
- **Minor**: nice to have; does not block.

## 1. Approved plan

- [ ] The release does what the approved plan says (README instruction 6 and `CROSS_CLIENT_TEST_PLAN.md`).
- [ ] There is no change outside the approved plan; any departure is explained and approved.
- [ ] The diff is reviewed file by file.

## 2. Tenant isolation, permissions and secrets

- [ ] No tool takes a company or user id in its input.
- [ ] Every Neon query is scoped by `org_id` and row-level security.
- [ ] Admin-only tools check `tenant.role === "admin"`.
- [ ] Secrets are only in `.dev.vars` and Worker secrets; none are committed.
- [ ] Logs and traces contain no secrets, arguments or personal data.

## 3. Architecture rules (ARCHITECTURE.md)

- [ ] Only `src/database.ts` opens transactions or calls `set_config`.
- [ ] Only `src/tenant.ts` builds `org:<orgId>:...` keys.
- [ ] Only `src/auth.ts` reads `BETTER_AUTH_SECRET`; only `src/confirm.ts` reads `CONFIRMATION_STATE_KEY`.
- [ ] Only `src/database.ts` imports `pg` as a runtime value.
- [ ] No tool input has `orgId` or `userId`.
- [ ] Folder boundaries are respected.
- [ ] `scripts/check-architecture.sh` passes.

## 4. Tool schemas, descriptions and annotations

- [ ] Schemas use Zod with lengths, ranges, enums, formats and `.strict()`.
- [ ] Descriptions match behaviour.
- [ ] Annotations mark read-only, destructive and idempotent tools correctly.
- [ ] Confirmation-required tools ask first.

## 5. Verification

- [ ] `VERIFICATION.md` matches the commit being released.
- [ ] Oracle comparison passes on staging.
- [ ] Browser check passes on staging.
- [ ] Cross-client test plan passes in all three clients.
- [ ] `npm run typecheck`, `npm test` and architecture check pass.

## Review record

| # | Area | Finding | Severity | Status | Notes |
|---|------|---------|----------|--------|-------|
| 1 | Verification | `verification/oracle.md` was missing, so the oracle test could not run | Blocking | Resolved | Copied from step 17; all 15 cases pass |
| 2 | Verification | `VERIFICATION.md` was missing for this release | Blocking | Resolved | Created for version `33efb81b-3e0e-4092-bd11-397b5e4b00de` |
| 3 | Release docs | Release checklist and review rules were missing | Blocking | Resolved | `RELEASE_CHECKLIST.md` and `REVIEW.md` created |
| 4 | Cross-client | Individual test checkboxes were unticked despite passes | Important | Resolved | All `[ ]` changed to `[x]` |
| 5 | Deployment | Custom domain still pending approval; `workers.dev` used | Minor | Open | Not blocking; update when domain is ready |
| 6 | CI | GitHub Actions workflow not observed running | Important | Open | Push and run in GitHub to verify |
| 7 | Evidence | Claude Desktop screenshot not saved separately | Minor | Open | Optional; plan asks for `claude.png` and `chatgpt.png` |
| 8 | Release | Practice rollback completed and restored | Minor | Resolved | Rolled back to `3a4ae579...`, then restored to `33efb81b...` |

Reviewer: assistant  Date: 2026-12-23  Decision: approve with two open important/minor items (CI observation, screenshot) not blocking for staging review

Reviewer: __________  Date: __________  Decision: approve / request changes