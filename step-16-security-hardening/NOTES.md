Live /mcp URL: https://learn-mcp-step-16.osqazi.workers.dev/mcp

## Work completed

- Copied Step 15 into `step-16-security-hardening/` and set it up as its own deployable step.
- Wrote `SECURITY.md` with the threat model, fixes and the test that proves each fix.
- Hardened token checks for issuer, audience and expiry, and kept user tokens from being passed to other services.
- Added per-tool scopes and clear 401 and 403 responses.
- Added elicitation confirmations for destructive tools, with the two-call fallback.
- Sealed confirmation state with HMAC, bound to company, user, tool, arguments and expiry.
- Tightened input schemas and re-checked membership and role in background work.
- Treated imported and stored text as data, not instructions.
- Kept secrets out of code, logs and tool results, and documented rotation.
- Added per-user rate limits and an audit log.
- Added and ran cross-tenant, security, tenant, import-consumer and task tests.
- Deployed Worker `learn-mcp-step-16` and verified `/mcp` in Claude and ChatGPT.
- Captured refused-request, injection-test, and working-call screenshots.

## How it was done

- Reviewed the whole server before changing code, then hardened one risk at a time.
- Used the existing ES256 signing path beside the old EdDSA key so Steps 13 to 15 stayed intact.
- Ran the typecheck and the full test suite after each major change.
- Verified the live server with bad tokens, refused tool calls, injected CSV text, and normal tool calls.

## Reflection

What I learned: I learned to treat security as code, not as advice to the model, by binding tenant, user, tool, arguments and expiry into every protected action.
What was hard and how I got past it: Sealing stateless confirmation state and wiring its verify hook took care, so I tested cross-user, cross-company, expired, tampered and changed-argument refusals until each one failed cleanly.
What I will learn next on my own: I will study Cloudflare rate-limiting bindings and OpenTelemetry tracing so the audit log becomes a production-grade observability layer.