#!/usr/bin/env bash
# v2 stage 2 gate checks.
# Called by infra/scripts/verify-v2-stage.sh 2; the exit code is the verdict.
# Helpers (pass/fail/summary) are in lib.sh; STAGE and REPO are exported.
#
# Database-free checks only. The checks that need a database are run by hand against the replica and, for the
# cut-over, against production (S2.6): verify-v2-migration.sh snapshot / verify, and rehearse-v2-archive.sh.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# S2.2: the archive migration's DROP plan is the reviewed one, and it archives exactly the tables the S2.1 verdicts name.
if out="$("$REPO/infra/scripts/verify-v2-migration.sh" plan 2>&1)"; then
  pass "archive migration: DROP plan equals docs/nov_30/sql_drop_list.md section 11, archived set equals the verdicts"
else
  fail "archive migration drifted from the reviewed drop list"
  printf '%s\n' "$out" | sed 's/^/        /'
fi

summary
