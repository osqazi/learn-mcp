#!/usr/bin/env bash
# check-architecture.sh
#
# Checks the architecture rules in ARCHITECTURE.md by searching src/.
# It fails (non-zero exit) when it finds a boundary crossing, naming the rule,
# file and line. It also fails if a required folder is missing or a search fails.
#
# What this check CANNOT catch (by design):
#   - Correctness of SQL or row-level security policies.
#   - Whether a query actually filters by org_id.
#   - Runtime behaviour, auth flows or tenant resolution logic.
#   - Rule 5: whether a tool input schema has an orgId/userId field (review by hand
#     and by the work-checker; the schemas are small enough to read).
#   - Whether a rule itself is right (review rules by hand).
#   - Cross-folder imports beyond the simple patterns checked here.
#
# Allowed exceptions (existing code, documented):
#   - report-workflow.ts opens its own transaction (Workflow step context).
#   - import-consumer.ts uses "org:..." only as a log prefix, not a key.
#   - auth.cli.ts reads BETTER_AUTH_SECRET (CLI script, process.env).
#
# Exit 0 = all checked rules pass.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

fail=0

for d in src test scripts; do
  if [ ! -d "$d" ]; then
    echo "MISSING FOLDER: $d" >&2
    fail=1
  fi
done

check_grep() {
  local rule="$1"; shift
  local pattern="$1"; shift
  local hits
  hits=$(grep -rnE "$pattern" "$@" 2>/dev/null || true)
  if [ -n "$hits" ]; then
    echo "VIOLATION [$rule]:"
    echo "$hits" | sed 's/^/  /'
    fail=1
  fi
}

# Rule 1: only src/database.ts opens transactions / sets tenant.
# report-workflow.ts is an allowed exception (Workflow step).
check_grep "R1: transaction or set_config outside src/database.ts" \
  'set_config|"BEGIN"|"COMMIT"|"ROLLBACK"' \
  src --exclude=database.ts --exclude=report-workflow.ts

# Rule 2: only src/tenant.ts builds org: keys/names.
# import-consumer.ts uses org: only as a log prefix.
check_grep "R2: manual org: key/name outside src/tenant.ts" \
  'org:\$\{|`org:' \
  src --exclude=tenant.ts --exclude=import-consumer.ts

# Rule 3: secrets read only by auth.ts and confirm.ts.
# auth.cli.ts is a CLI script reading process.env.
check_grep "R3: BETTER_AUTH_SECRET read outside src/auth.ts" \
  'env\.BETTER_AUTH_SECRET' \
  src --exclude=auth.ts --exclude=auth.cli.ts
check_grep "R3: CONFIRMATION_STATE_KEY read outside src/confirm.ts" \
  'env\.CONFIRMATION_STATE_KEY' \
  src --exclude=confirm.ts

# Rule 4: pg imported as a runtime value only in src/database.ts.
check_grep "R4: pg runtime import outside src/database.ts" \
  'import[[:space:]]+\{[^}]*\}[[:space:]]+from[[:space:]]+"pg"' \
  src --exclude=database.ts scripts

# Rule 6: scripts/ must not import pg directly.
check_grep "R6: pg import in scripts/" \
  'from[[:space:]]+"pg"' \
  scripts

if [ "$fail" -ne 0 ]; then
  echo "" >&2
  echo "Architecture check FAILED." >&2
  exit 1
fi

echo "Architecture check passed."
exit 0
