#!/usr/bin/env bash
#
# Phase 1.8 — the backfill's exit gate.
#
#   infra/scripts/verify-workflow-backfill.sh [--before | --final]
#
# Exit 0 means scripts/backfill-workflow-v2.ts carried every legacy CRM row into
# the target model, traceably and without touching anything it must not. Non-zero
# means read the report; do not treat the backfill as done.
#
# Two-shot usage, matching how Stage 2/5.1 actually run it:
#
#   infra/scripts/verify-workflow-backfill.sh --before   # snapshot untouchable
#                                                          # tables, BEFORE the run
#   pnpm backfill:workflow-v2 -- --apply                  # the real run
#   infra/scripts/verify-workflow-backfill.sh             # the gate itself
#
# `--final` is the Stage 5.1 gate (stage-5.md): everything below PLUS section G, the
# ten zero-row assertions that must hold before the 5.3 contract migration. It needs
#   STAGE_2_DEPLOY_TS   when the Stage 2 build went live (ISO timestamp; no default)
#   STEP_0_TS           the final run's "Step 0 snapshot at" (defaults to the line in
#                       docs/new/implementation_plan/backfill-report-final.md)
# and is run after `pnpm backfill:workflow-v2 -- --apply --final`.
#
# Without a `--before` snapshot on disk, section B's "untouched" checks are
# skipped with a warning rather than failed — there is nothing to diff against.
#
# Targets the self-hosted replica by default (SELFHOST_SUPERUSER_URL), the same
# posture as verify-phase1/2/3.sh. Point DIRECT_URL/SELFHOST_SUPERUSER_URL at
# production only with the user's go-ahead (stage-1.md's per-phase convention).
#
# Sections:
#   A. Preconditions (the migration + the script's artefacts exist)
#   B. Untouched tables: audit_logs, offer_events, finance (checksum vs --before)
#   C. No orphans: every legacy row has a map entry (or a reasoned archived_only)
#   D. Per-concept completeness (leads -> customer/requirement/shortlist/inquiry;
#      every contact_attempt -> exactly one inquiry; offers/showings wired)
#   E. No live requirement without an advisor; advisor history exists
#   F. Idempotency: running the backfill again touches zero new rows
#   G. (--final only) Stage 5.1: ready for the contract migration

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SNAPSHOT_FILE="${WORKFLOW_BACKFILL_SNAPSHOT:-/tmp/gezalink-workflow-backfill-before.sha256}"

SUPER_URL="${SELFHOST_SUPERUSER_URL:-${DIRECT_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}}"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
warn() { printf '  \033[33mWARN\033[0m  %s\n' "$1"; }
info() { printf '        %s\n' "$1"; }

local_major="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  run_q() { psql "$SUPER_URL" -X -A -t -q --no-psqlrc -f -; }
elif command -v docker >/dev/null 2>&1; then
  run_q() {
    docker run --rm -i --network=host -e PGURL="$SUPER_URL" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -A -t -q --no-psqlrc -f -'
  }
else
  echo "error: need psql >= 17 or docker." >&2; exit 1
fi

q() { printf '%s\n' "$1" | run_q 2>/dev/null; }

check_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then pass "$label: $actual"
  else fail "$label: got $actual, expected $expected"; fi
}

if ! q 'select 1' >/dev/null; then
  echo "error: cannot reach ${SUPER_URL%%\?*}" >&2
  echo "       docker compose -f infra/docker-compose.selfhost.yml up -d" >&2
  echo "       infra/scripts/provision-selfhost-db.sh" >&2
  exit 1
fi

UNTOUCHABLE_TABLES=(audit_logs offer_events notification_logs in_app_notifications invoices transaction_ledger_entries payout_requests legal_documents)

# Per-row (id, hash) lines, not one aggregate checksum: the sanctioned
# `_transition_*` functions legitimately INSERT new audit_logs rows
# (`requirement_status_changed`, `customer_merge_review`, `customer_status_changed`)
# as part of their normal contract (stage-1.md's own Phase 1.7 section says so for
# `_transition_requirement`), so "untouched" means every PRE-EXISTING row survives
# byte-identical — appending new rows is expected, not a violation. D9 principle 4
# is about rewriting or losing history, not about the table staying static.
dump_rows() {
  local t="$1"
  q "select id::text || E'\t' || md5(row(${t}.*)::text) from ${t} order by id;"
}

snapshot_untouchables() {
  local t
  for t in "${UNTOUCHABLE_TABLES[@]}"; do
    echo "=== $t ==="
    dump_rows "$t"
  done
}

printf '\n\033[1mPhase 1.8 gate — the workflow-v2 backfill\033[0m\n'
printf '  db: %s\n' "${SUPER_URL%%\?*}"

MODE="${1:-}"
if [[ -n "$MODE" && "$MODE" != "--before" && "$MODE" != "--final" ]]; then
  echo "usage: $0 [--before | --final]" >&2; exit 2
fi

if [[ "$MODE" == "--before" ]]; then
  snapshot_untouchables >"$SNAPSHOT_FILE"
  echo "→ snapshot of untouchable tables written to $SNAPSHOT_FILE"
  echo "  now run: pnpm backfill:workflow-v2 -- --apply"
  echo "  then:    infra/scripts/verify-workflow-backfill.sh"
  exit 0
fi

# ===========================================================================
printf '\n\033[1mA. Preconditions\033[0m\n'
# ===========================================================================

check_eq "legacy_record_map exists (20261002200000 applied)" 1 \
  "$(q "select count(*) from pg_class where relname='legacy_record_map' and relnamespace='public'::regnamespace;")"
check_eq "legacy_crm_archive exists" 1 \
  "$(q "select count(*) from pg_class where relname='legacy_crm_archive' and relnamespace='public'::regnamespace;")"
if [[ -f "$REPO/scripts/backfill-workflow-v2.ts" ]]; then pass "backfill-workflow-v2.ts is committed"
else fail "scripts/backfill-workflow-v2.ts is missing"; fi

# ===========================================================================
printf '\n\033[1mB. Untouched tables (every pre-existing row survives, vs --before)\033[0m\n'
# ===========================================================================
#
# D9 principle 4: financial and legal rows are untouched. The one CRM pointer on a
# financial row (listing_transactions.lead_id) is recorded in the map/archive
# before the column is dropped (Stage 5.3) — it is not rewritten here either.
# New audit_logs rows from the sanctioned _transition_* functions are expected
# (see snapshot_untouchables's comment) and not treated as a violation.

if [[ -f "$SNAPSHOT_FILE" ]]; then
  after="$(mktemp)"
  snapshot_untouchables >"$after"
  t=""
  missing_total=0
  while IFS= read -r line; do
    if [[ "$line" == "=== "*" ===" ]]; then
      t="${line#=== }"; t="${t% ===}"
      continue
    fi
    [[ -z "$line" ]] && continue
    if ! grep -qF -- "$line" "$after"; then
      missing_total=$((missing_total + 1))
      info "missing/changed in $t: ${line%%$'\t'*}"
    fi
  done <"$SNAPSHOT_FILE"
  check_eq "every pre-existing row in audit_logs/offer_events/finance survives unchanged" 0 "$missing_total"
  rm -f "$after"
else
  warn "no --before snapshot at $SNAPSHOT_FILE — run with --before first, then after the real backfill run"
fi

# ===========================================================================
printf '\n\033[1mC. No orphans — every legacy row is mapped or reasoned archived_only\033[0m\n'
# ===========================================================================
#
# D9 principle 5: a verifier fails the migration if any legacy row lacks a map
# entry or an explicit, reasoned archived_only disposition.

LEGACY_TABLES=(leads contact_attempts property_requests callbacks offer_advisor_actions lead_submission_log customer_identities customer_contact_points)

for t in "${LEGACY_TABLES[@]}"; do
  rows="$(q "select count(*) from $t;")"
  mapped="$(q "select count(distinct source_id) from legacy_record_map where source_table = '$t';")"
  archived="$(q "select count(distinct source_id) from legacy_crm_archive where source_table = '$t';")"
  check_eq "$t: rows == distinct mapped source_id" "$rows" "$mapped"
  check_eq "$t: rows == distinct archived source_id" "$rows" "$archived"
done

check_eq "every archived_only map row has a note" 0 \
  "$(q "select count(*) from legacy_record_map where relation = 'archived_only' and note is null;")"
check_eq "no map row with relation <> archived_only has a null target_id" 0 \
  "$(q "select count(*) from legacy_record_map where relation <> 'archived_only' and target_id is null;")"

# ===========================================================================
printf '\n\033[1mD. Per-concept completeness\033[0m\n'
# ===========================================================================

check_eq "every contact_attempts row maps to exactly one inquiry" "$(q 'select count(*) from contact_attempts;')" \
  "$(q "select count(*) from (select source_id from legacy_record_map where source_table='contact_attempts' and relation='inquiry' group by source_id having count(*) = 1) s;")"

check_eq "every lead maps to exactly one customer" "$(q 'select count(*) from leads;')" \
  "$(q "select count(*) from (select source_id from legacy_record_map where source_table='leads' and relation='customer' group by source_id having count(*) = 1) s;")"

check_eq "every lead maps to exactly one requirement" "$(q 'select count(*) from leads;')" \
  "$(q "select count(*) from (select source_id from legacy_record_map where source_table='leads' and relation='requirement' group by source_id having count(*) = 1) s;")"

check_eq "every lead maps to at least one shortlist row (interaction)" "$(q 'select count(*) from leads;')" \
  "$(q "select count(*) from (select distinct source_id from legacy_record_map where source_table='leads' and relation='interaction') s;")"

check_eq "every lead maps to at least one inquiry (inquiry or converted attempt)" "$(q 'select count(*) from leads;')" \
  "$(q "select count(*) from leads l where exists (
         select 1 from legacy_record_map m where m.source_table='leads' and m.source_id=l.id and m.relation='inquiry'
       ) or exists (
         select 1 from contact_attempts ca
          where ca.converted_lead_id = l.id and ca.status = 'converted'
            and exists (select 1 from legacy_record_map m2
                         where m2.source_table='contact_attempts' and m2.source_id=ca.id and m2.relation='inquiry')
       );")"

check_eq "every offer has customer_id and status_v2" 0 \
  "$(q "select count(*) from offers where customer_id is null or status_v2 is null;")"
check_eq "every offer with a lead_id has requirement_id" 0 \
  "$(q "select count(*) from offers where lead_id is not null and requirement_id is null;")"
check_eq "every showing_request has customer_id and status_v2" 0 \
  "$(q "select count(*) from showing_requests where customer_id is null or status_v2 is null;")"
check_eq "every showing_request with a lead_id has requirement_id" 0 \
  "$(q "select count(*) from showing_requests where lead_id is not null and requirement_id is null;")"

# ===========================================================================
printf '\n\033[1mE. Advisor ownership\033[0m\n'
# ===========================================================================

check_eq "no live (active/paused) requirement lacks an advisor" 0 \
  "$(q "select count(*) from property_requirements where status in ('active','paused') and current_advisor_id is null;")"
check_eq "every requirement with an advisor has advisor history" 0 \
  "$(q "select count(*) from property_requirements r
         where r.current_advisor_id is not null
           and not exists (select 1 from requirement_advisor_events e where e.requirement_id = r.id);")"

# ===========================================================================
printf '\n\033[1mF. Idempotency: a second run would touch zero new rows\033[0m\n'
# ===========================================================================
#
# A DRY RUN (the script's default — it rolls back) is enough to prove this: it
# exercises every step's own "already mapped?" check against the live data
# without writing anything, so there is no state to clean up afterward and no
# risk of clobbering the report file a prior real --apply run just wrote.

rerun_log="$(mktemp)"
if (cd "$REPO" && DIRECT_URL="$SUPER_URL" DATABASE_URL="$SUPER_URL" pnpm backfill:workflow-v2 >"$rerun_log" 2>&1); then
  pass "backfill dry run succeeded"
else
  fail "backfill dry run failed"
  tail -40 "$rerun_log" | sed 's/^/        /'
fi
nonzero_mapped="$(grep -E '^\| [^|]+ \|' "$rerun_log" | awk -F'|' 'NR>1 { gsub(/ /,"",$4); if ($4+0 > 0) print }' | wc -l | tr -d ' ')"
check_eq "every step's Mapped column is 0 on re-run" 0 "${nonzero_mapped:-0}"
if [[ "${nonzero_mapped:-0}" != "0" ]]; then
  grep -E '^\| [^|]+ \|' "$rerun_log" | sed 's/^/        /'
fi
rm -f "$rerun_log"

# ===========================================================================
if [[ "$MODE" == "--final" ]]; then
printf '\n\033[1mG. Stage 5.1 — ready for the contract migration (each must be 0)\033[0m\n'
# ===========================================================================
#
# stage-5.md Phase 5.1 task 2. Run immediately after
# `pnpm backfill:workflow-v2 -- --apply --final`, and again right before 5.3 applies.

FINAL_REPORT="$REPO/docs/new/implementation_plan/backfill-report-final.md"
STEP_0_TS="${STEP_0_TS:-}"
if [[ -z "$STEP_0_TS" && -f "$FINAL_REPORT" ]]; then
  STEP_0_TS="$(sed -n 's/^- Step 0 snapshot at: //p' "$FINAL_REPORT" | head -1)"
fi
if [[ -z "${STAGE_2_DEPLOY_TS:-}" ]]; then
  fail "STAGE_2_DEPLOY_TS is not set — export the Stage 2 production deploy time (ISO timestamp)"
fi
if [[ -z "$STEP_0_TS" ]]; then
  fail "STEP_0_TS is unknown — run the backfill with --apply --final, or export STEP_0_TS"
fi
# Both values are interpolated into SQL as timestamptz literals, so make them prove it.
ts_ok() { [[ -n "$1" ]] && [[ "$(q "select '$1'::timestamptz is not null;" 2>/dev/null)" == "t" ]]; }
if [[ -n "${STAGE_2_DEPLOY_TS:-}" && -n "$STEP_0_TS" ]]; then
  if ! [[ "$STEP_0_TS" =~ ^[0-9TZ:.+\ -]+$ && "$STAGE_2_DEPLOY_TS" =~ ^[0-9TZ:.+\ -]+$ ]] \
     || ! ts_ok "$STEP_0_TS" || ! ts_ok "$STAGE_2_DEPLOY_TS"; then
    fail "STEP_0_TS / STAGE_2_DEPLOY_TS are not valid timestamps (got '$STEP_0_TS' / '${STAGE_2_DEPLOY_TS}')"
    STEP_0_TS=""
  fi
fi

if [[ -n "$STEP_0_TS" && -n "${STAGE_2_DEPLOY_TS:-}" ]]; then
  info "STEP_0_TS=$STEP_0_TS  STAGE_2_DEPLOY_TS=$STAGE_2_DEPLOY_TS"

  check_eq "offers without customer/requirement/state" 0 \
    "$(q "select count(*) from offers where customer_id is null or requirement_id is null or status_v2 is null;")"
  check_eq "showings without customer/requirement/state" 0 \
    "$(q "select count(*) from showing_requests where customer_id is null or requirement_id is null or status_v2 is null;")"
  check_eq "agreements without an offer" 0 \
    "$(q "select count(*) from agreements where offer_id is null;")"

  # No orphans (diagnosis §8): the anti-join form, so a surplus map entry cannot mask a gap.
  for t in "${LEGACY_TABLES[@]}"; do
    check_eq "$t: rows without a map entry" 0 \
      "$(q "select count(*) from $t where id not in (select source_id from legacy_record_map where source_table='$t');")"
  done
  for t in "${LEGACY_TABLES[@]}"; do
    check_eq "$t: rows without a final archive snapshot (>= STEP_0_TS)" 0 \
      "$(q "select count(*) from $t where id not in (select source_id from legacy_crm_archive where source_table='$t' and archived_at >= '$STEP_0_TS'::timestamptz);")"
  done
  # The dropped COLUMNS of kept tables (offers.tenant_id, showing_requests.client_id, ...) are
  # archived under '<table>.legacy_columns' — 5.3 drops them, so they need a final snapshot too.
  for t in offers showing_requests agreements listing_transactions lister_verification_tasks; do
    check_eq "$t: rows without a final dropped-column snapshot (>= STEP_0_TS)" 0 \
      "$(q "select count(*) from $t where id not in (select source_id from legacy_crm_archive where source_table='$t.legacy_columns' and archived_at >= '$STEP_0_TS'::timestamptz);")"
  done

  check_eq "codes bound to an agreement whose custodian isn't filled_by" 0 \
    "$(q "select count(*) from agreement_codes c join agreements a on a.id=c.agreement_id where c.allocated_to_id is distinct from a.filled_by_id;")"
  check_eq "lister tasks still lead-only" 0 \
    "$(q "select count(*) from lister_verification_tasks where lead_id is not null and requirement_id is null;")"
  check_eq "live requirements without advisor" 0 \
    "$(q "select count(*) from property_requirements where status in ('active','paused') and current_advisor_id is null;")"
  check_eq "post-Stage-2 deals without offer" 0 \
    "$(q "select count(*) from listing_transactions where offer_id is null and closed_at >= '$STAGE_2_DEPLOY_TS'::timestamptz;")"
  check_eq "leads written after Stage 2" 0 \
    "$(q "select count(*) from leads where created_at >= '$STAGE_2_DEPLOY_TS'::timestamptz;")"

  if [[ -f "$FINAL_REPORT" ]]; then pass "backfill-report-final.md is present"
  else fail "docs/new/implementation_plan/backfill-report-final.md is missing — run the backfill with --apply --final and commit it"; fi
fi
fi

# ===========================================================================
if [[ "$FAILED" -eq 0 ]]; then
  echo
  echo "Phase 1.8 gate${MODE:+ ($MODE)}: OPEN"
  exit 0
else
  echo
  echo "Phase 1.8 gate${MODE:+ ($MODE)}: CLOSED — see FAIL lines above"
  exit 1
fi
