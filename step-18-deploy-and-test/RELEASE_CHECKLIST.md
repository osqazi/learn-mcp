# Release checklist (step 18)

Use this checklist for every release. Do not deploy to production while any blocking finding or required check is unresolved.

## 1. Versioning

- [ ] All changes are committed in git with a clear message.
- [ ] The release has a version tag or note in `NOTES.md`.
- [ ] The Worker version id is recorded after deploy (`cf workers deployments list --worker learn-mcp-step-18`).
- [ ] `VERIFICATION.md` names the commit and version id being released.

## 2. Changelog

- [ ] `CHANGELOG` or release notes list what changed, including breaking tool or schema changes.
- [ ] Breaking changes keep the old field or behaviour for one release and announce the change.
- [ ] Database migrations are backward-compatible (expand, then deploy, then contract).

## 3. Pre-release checks

- [ ] `npm run typecheck` passes.
- [ ] `npm test` passes.
- [ ] `bash scripts/check-architecture.sh` passes.
- [ ] Oracle comparison passes on staging (`npx vitest run --config vitest.oracle.config.ts`).
- [ ] Browser check passes on staging (widgets render and get their tool result).
- [ ] Cross-client test plan passes in claude.ai, Claude Desktop and ChatGPT.
- [ ] No secrets are committed (only `.dev.vars.example` with placeholders).
- [ ] `git diff` reviewed for changes outside the approved plan.

## 4. Release gate (from docs/agentic-app-verification.md)

Before production:

- [ ] Re-run the oracle comparison on staging.
- [ ] Re-run the browser check on staging.
- [ ] Update `VERIFICATION.md` for the commit being released.
- [ ] Record the version id and date in the run record.

## 5. Gradual rollout

- [ ] Upload the new version without making it live.
- [ ] Deploy it beside the old version at a small percentage (for example 10%).
- [ ] Watch logs and traces for the rollout window.
- [ ] Raise to 100% only if no blocking issue appears.
- [ ] Roll back at once if a blocking issue appears.

## 6. Rollback

- [ ] The previous version id is recorded before release.
- [ ] Rollback command is known: redeploy the previous build or use `cf rollback`.
- [ ] Practice rollback has been done at least once for this step.
- [ ] After rollback, smoke-test `/mcp` and one read tool.

## 7. What to watch after each release (logs and traces)

- [ ] Error rate and exception count for one hour.
- [ ] Tool-call durations, sorted by slowest; check `db.tenant_transaction` spans.
- [ ] `result: "error"` and `result: "exception"` lines by `tool` and `errorType`.
- [ ] Cross-tenant leaks: filter logs by `orgId` and confirm each tool touches only its own company.
- [ ] Widget rendering failures reported by clients.
- [ ] Queue and workflow run status for imports and reports.

## 8. Post-deploy smoke test

- [ ] List tools on production `/mcp`.
- [ ] Make one read call as a test user.
- [ ] Check that the Worker version id matches the release.

## 9. Review

- [ ] `REVIEW.md` approved before production.
- [ ] Review findings marked blocking, important or minor.
- [ ] No blocking finding or required check unresolved.