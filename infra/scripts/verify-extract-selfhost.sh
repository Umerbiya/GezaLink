#!/usr/bin/env bash
#
# dec-13 R4.4 (AUD-035) — smoke check for `extract-live-sql.sh --selfhost`.
#
# Runs the self-hosted extraction twice into temporary directories (never into infra/postgres/extracted/) and
# checks that it completes, writes the expected files, writes nothing Supabase-only, is byte-identical from one
# run to the next (EXTRACTION.txt, which carries the time, aside), and that the signature generator fed with it
# is deterministic too. Needs a SCRATCH self-hosted database (roles.sql + `prisma migrate deploy`); never point
# it at production, the extraction reads every role's grants and the check is not worth a superuser there.
#
#   DIRECT_URL=postgres://postgres:<pw>@localhost:55433/<scratch> infra/scripts/verify-extract-selfhost.sh
#   infra/scripts/verify-extract-selfhost.sh --container gezalink-selfhost-postgres --user postgres --db <scratch>
#
# Extra arguments are passed to extract-live-sql.sh after --selfhost.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILED=0
pass() { printf '  PASS  %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; FAILED=1; }

for run in 1 2; do
  "$HERE/extract-live-sql.sh" --selfhost --out "$WORK/run$run" "$@" >"$WORK/run$run.log" 2>&1 \
    && pass "run $run completed" || { fail "run $run failed"; cat "$WORK/run$run.log"; exit 1; }
done

for f in EXTRACTION.txt cron-jobs.txt extensions.txt functions.sql functions-index.txt grants-routine.sql \
         grants-sequence.sql grants-table.sql indexes.sql live-schema.sql policies.sql rls-tables.txt \
         table-rowcounts.txt triggers.sql views.sql; do
  [[ -f "$WORK/run1/$f" ]] || fail "missing $f"
done
for f in storage-buckets.txt storage-objects.tsv storage-summary.txt auth-inventory.txt; do
  [[ ! -e "$WORK/run1/$f" ]] || fail "$f is Supabase-only and must not be written in selfhost mode"
done
head -1 "$WORK/run1/cron-jobs.txt" | grep -q '^# self-hosted' && pass "cron-jobs.txt is the note" || fail "cron-jobs.txt is not the note"
tail -5 "$WORK/run1/live-schema.sql" | grep -q 'PostgreSQL database dump complete' && pass "live-schema.sql is complete" || fail "live-schema.sql is truncated"
grep -qE '^\\(un)?restrict |^-- Dumped by pg_dump' "$WORK/run1/live-schema.sql" && fail "live-schema.sql still has \\restrict / client-version lines" || pass "no \\restrict token in live-schema.sql"

if diff -rq -x EXTRACTION.txt "$WORK/run1" "$WORK/run2" >/dev/null; then pass "two runs are byte-identical"; else fail "two runs differ"; diff -rq -x EXTRACTION.txt "$WORK/run1" "$WORK/run2"; fi

for run in 1 2; do
  EXTRACTED_DIR="$WORK/run$run" SIGNATURES_OUT="$WORK/sig$run.ts" \
    pnpm --dir "$REPO" --filter @Gezalink/api-server generate:signatures >"$WORK/sig$run.log" 2>&1 \
    || { fail "generate:signatures failed on run $run"; cat "$WORK/sig$run.log"; }
done
cmp -s "$WORK/sig1.ts" "$WORK/sig2.ts" && pass "generate:signatures output is deterministic" || fail "generate:signatures output differs"

exit "$FAILED"
