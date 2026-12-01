#!/usr/bin/env bash
#
# Phase 0.1 / 0.5 — the schema-drift gate.
#
# Answers three separate questions that are easy to conflate:
#
#   A. Does the local replica match the live database, object for object?
#      (If not, everything built against the replica is built on a lie.)
#   B. Does the live database match prisma/schema.prisma?
#      (Prisma-visible drift: tables, columns, indexes, foreign keys.)
#   C. Is the recorded migration history internally consistent?
#
# Usage:
#   set -a && . apps/portal/.env && set +a     # for DIRECT_URL (question B)
#   infra/scripts/verify-schema-drift.sh
#
# Exit code 0 means every check passed. Non-zero means the gate is closed —
# read the report, do not proceed to Phase 1.
#
# NOTE ON WHAT IS DELIBERATELY NOT CHECKED: this script does not try to rebuild
# the database from migration files. That path is known-impossible — see the
# header of build-dev-replica.sh — so asserting it would only ever fail.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXTRACTED="$HERE/../postgres/extracted"
DB_URL="${DEV_DATABASE_URL:-postgres://gezalink:devpassword@localhost:55432/gezalink}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
info() { printf '        %s\n' "$1"; }

rq() { psql "$DB_URL" -X -A -t --no-psqlrc -c "$1"; }

# ===========================================================================
echo
echo "A. Local replica vs. extracted live schema"
echo "──────────────────────────────────────────────────────────────────────"

# --- object counts ---------------------------------------------------------
check_count() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    pass "$label: $actual"
  else
    fail "$label: replica has $actual, live had $expected"
  fi
}

# v2 S2.5: counted from the schema dump, not from table-rowcounts.txt (that file is production's v1 snapshot).
live_tables=$(grep -c '^CREATE TABLE public\.' "$EXTRACTED/live-schema.sql")
check_count "table count" "$live_tables" \
  "$(rq "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind='r'")"

live_fns=$(wc -l < "$EXTRACTED/functions-index.txt")
check_count "function count" "$live_fns" \
  "$(rq "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.prokind='f'")"

live_secdef=$(grep -c 'SECURITY DEFINER' "$EXTRACTED/functions-index.txt")
check_count "SECURITY DEFINER function count" "$live_secdef" \
  "$(rq "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.prosecdef and p.prokind='f'")"

live_rls=$(wc -l < "$EXTRACTED/rls-tables.txt")
check_count "RLS-enabled table count" "$live_rls" \
  "$(rq "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind='r' and c.relrowsecurity")"

live_pol=$(grep -c '^CREATE POLICY' "$EXTRACTED/policies.sql")
check_count "policy count" "$live_pol" \
  "$(rq "select count(*) from pg_policies where schemaname='public'")"

# --- function bodies, name by name -----------------------------------------
# A matching count proves nothing about the bodies. Compare identities.
cut -d'|' -f1 "$EXTRACTED/functions-index.txt" | sort > "$WORK/fn-live.txt"
rq "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prokind='f'" | sort > "$WORK/fn-replica.txt"
if diff -q "$WORK/fn-live.txt" "$WORK/fn-replica.txt" >/dev/null; then
  pass "function signatures identical"
else
  fail "function signatures differ"
  diff "$WORK/fn-live.txt" "$WORK/fn-replica.txt" | head -20 | sed 's/^/        /'
fi

# --- the mobile views' security posture ------------------------------------
# mobile_listings / mobile_listing_media / mobile_sub_cities are read directly
# by both Expo apps. They are NOT security_invoker, so they run with their
# owner's privileges and bypass RLS on the base tables; their filtering lives
# in the WHERE clause. Recreate them owned by a non-privileged role, or with
# security_invoker=true, and anon reads silently return zero rows — the base
# tables are RLS-enabled with no permissive policy for anon.
invoker=$(rq "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
              where n.nspname='public' and c.relkind='v'
                and 'security_invoker=true' = any(coalesce(c.reloptions, '{}'))")
if [[ "$invoker" == "0" ]]; then
  pass "mobile views are not security_invoker (bypass RLS as intended)"
else
  fail "$invoker view(s) are security_invoker — anon reads will return no rows"
fi

# ===========================================================================
echo
echo "B. Live database vs. prisma/schema.prisma"
echo "──────────────────────────────────────────────────────────────────────"

BASELINE="$EXTRACTED/accepted-drift.sql"

if [[ -z "${DIRECT_URL:-}" ]]; then
  info "SKIPPED — DIRECT_URL not set (source apps/portal/.env to run this)"
else
  # Prisma 7 removed --from-url; the datasource comes from prisma.config.ts,
  # which reads DIRECT_URL. Prisma prints its config banner on STDOUT, so it
  # has to be filtered or it lands in the comparison.
  ( cd "$HERE/../../packages/database" \
    && pnpm exec prisma migrate diff \
         --from-config-datasource \
         --to-schema prisma/schema.prisma \
         --script ) 2>"$WORK/drift.err" \
    | grep -v '^Loaded Prisma config' | sed '/./,$!d' > "$WORK/drift.sql"

  if [[ ! -s "$WORK/drift.sql" && -s "$WORK/drift.err" ]]; then
    fail "prisma migrate diff errored"
    sed 's/^/        /' "$WORK/drift.err" | head -10
  else
    # Compare against the reviewed baseline rather than demanding zero drift.
    # The 29 statements in the baseline are accepted (findings §2.2-2.3) —
    # gating on "must be empty" would mean a gate that can never open, which
    # trains everyone to ignore it. Gating on "must not have CHANGED" keeps it
    # meaningful: anything new fails loudly.
    # Strip the header from the baseline, and trailing blank lines from both —
    # otherwise a stray newline reads as drift.
    sed -n '/^-- DropForeignKey/,$p' "$BASELINE" | sed -e :a -e '/^\n*$/{$d;N;};/\n$/ba' \
      > "$WORK/baseline-body.sql"
    sed -e :a -e '/^\n*$/{$d;N;};/\n$/ba' "$WORK/drift.sql" > "$WORK/drift-trimmed.sql"
    mv "$WORK/drift-trimmed.sql" "$WORK/drift.sql"
    if diff -q "$WORK/baseline-body.sql" "$WORK/drift.sql" >/dev/null 2>&1; then
      n=$(grep -c '^-- ' "$WORK/drift.sql")
      pass "drift matches the accepted baseline ($n statements, findings §2.2-2.3)"
    else
      fail "drift has CHANGED since the accepted baseline"
      info "the live schema or prisma/schema.prisma moved. Delta (< baseline, > now):"
      diff "$WORK/baseline-body.sql" "$WORK/drift.sql" | grep -E '^[<>]' \
        | head -20 | sed 's/^/        /'
      info "review it, then fix — or re-baseline deliberately into"
      info "infra/postgres/extracted/accepted-drift.sql (keeping its header)."
    fi
  fi
fi

# ===========================================================================
echo
echo "C. Migration history consistency"
echo "──────────────────────────────────────────────────────────────────────"

if [[ -z "${DIRECT_URL:-}" ]]; then
  info "SKIPPED — DIRECT_URL not set"
else
  # Only rows that are still live count as duplicates. A migration that failed
  # and was recovered with `prisma migrate resolve` leaves the failed attempt
  # behind with rolled_back_at set, alongside the successful row — that is
  # Prisma's documented recovery pattern and an audit trail worth keeping, not
  # corruption. `20260924160000_lead_closure_reason` is exactly that case.
  dupes=$(psql "$DIRECT_URL" -X -A -t --no-psqlrc -c \
    "select coalesce(string_agg(migration_name||' x'||n, ', '), '')
     from (select migration_name, count(*) n from _prisma_migrations
           where rolled_back_at is null
           group by migration_name having count(*) > 1) d")
  if [[ -z "$dupes" ]]; then
    pass "no duplicate applied rows in _prisma_migrations"
  else
    fail "duplicate applied rows in _prisma_migrations: $dupes"
    info "two non-rolled-back rows for one migration; prisma migrate status will disagree"
  fi

  # The check the duplicate scare was standing in for: a migration recorded as
  # applied whose DDL never ran. That is what bit recently_viewed, and
  # `migrate status` cannot see it — it only reads the bookkeeping table.
  # Output goes to a file first: `grep -q` exits on the first match, pnpm takes
  # SIGPIPE, and `set -o pipefail` would report that as a failed check.
  pnpm --dir "$HERE/../../packages/database" exec prisma migrate status \
    > "$WORK/migrate-status.txt" 2>&1 || true
  if grep -q 'Database schema is up to date' "$WORK/migrate-status.txt"; then
    pass "prisma migrate status: history consistent"
  else
    fail "prisma migrate status reports a problem"
    sed 's/^/        /' "$WORK/migrate-status.txt" | tail -8
  fi

  on_disk=$(find "$HERE/../../packages/database/prisma/migrations" \
              -name migration.sql | wc -l)
  recorded=$(psql "$DIRECT_URL" -X -A -t --no-psqlrc -c \
              "select count(distinct migration_name) from _prisma_migrations")
  check_count "migrations recorded vs on disk" "$on_disk" "$recorded"
fi

# ===========================================================================
echo
if [[ $FAILED -eq 0 ]]; then
  echo "Gate OPEN — all checks passed."
else
  echo "Gate CLOSED — see docs/api/phase-0-findings.md before proceeding."
fi
exit $FAILED
