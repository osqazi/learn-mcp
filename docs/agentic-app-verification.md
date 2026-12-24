# Agentic app verification gate

This document defines the checks that must pass before a release goes to production.

## Verification levels

1. Static checks: typecheck and architecture rules pass.
2. Runtime tests: the test suite passes in the Workers runtime.
3. Oracle comparison: tool results match expected values from the live database.
4. Browser check: widgets render and get their tool result in a real client.

## Release gate (before production)

Before any production deploy:

1. Re-run the oracle comparison on staging.
2. Re-run the browser check on staging.
3. Update `VERIFICATION.md` for the commit being released.
4. Record the version id and the date in the run record.

No production deploy while any blocking finding or required check is unresolved. If the work must depart from the approved plan, explain why and wait for approval of the revised plan before continuing. After each fix, re-run the affected checks and update the release evidence.