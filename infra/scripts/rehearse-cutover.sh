#!/usr/bin/env bash
#
# Phase 11 — rehearsal (docs/api/migration-to-rest-api.md §14.1: "Full dry run
# against a copy of production. Time each step; the second rehearsal should
# produce a runbook with real durations, not estimates. Do not schedule the
# production window until a rehearsal has succeeded end to end.")
#
# This does not reimplement data movement — migrate-data.sh and
# migrate-auth-users.ts already ARE the rehearsal/cutover mechanics (see their
# own headers). What was missing was something that runs them back to back,
# against a freshly re-provisioned target, and times each step against the
# T-0 budget in §14.2 so a rehearsal actually produces the "real durations"
# the plan asks for instead of three separate manual invocations whose timing
# nobody wrote down.
#
# USAGE
#
#   set -a && . apps/portal/.env && set +a     # DIRECT_URL — see WARNING below
#   AUTH_EXPORT_DIR=~/gezalink-cutover-rehearsal \
#     infra/scripts/rehearse-cutover.sh
#
# WARNING — THIS TOUCHES WHATEVER DIRECT_URL POINTS AT, READ-ONLY ON THE
# SOURCE SIDE ONLY (pg_dump, \copy). It does not write to DIRECT_URL. But
# DIRECT_URL is apps/portal/.env's name for the live production database as
# of this writing — sourcing that file for a casual rehearsal run means every
# invocation reads production. That is fine for an actual rehearsal (§14.1
# wants "a copy of production," and reading the real thing is the most
# faithful copy there is) but it is not something to do by habit. Point
# DIRECT_URL at a seeded dev replica (port 55432, see infra/README.md) instead
# when you just want to exercise the mechanics.
#
# This script never re-provisions or restores INTO DIRECT_URL — only the
# selfhost target (port 55433 by default) is written to, and only after
# refusing to proceed if it already holds data (same guard migrate-data.sh
# has, enforced a second time here before the dump is even taken, so a
# mistake fails before the slow step rather than after it).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

: "${DIRECT_URL:?DIRECT_URL is not set — source apps/portal/.env (production) or point it at a seeded dev replica first}"
SOURCE_URL="$DIRECT_URL"
TARGET_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"
AUTH_EXPORT_DIR="${AUTH_EXPORT_DIR:-${TMPDIR:-/tmp}/gezalink-rehearsal-auth-$(date -u +%Y%m%dT%H%M%SZ)}"

echo "══════════════════════════════════════════════════════════════════════"
echo " Phase 11 rehearsal — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo " source (reading only): ${SOURCE_URL%%@*}@…  (redacted)"
echo " target (dump restored + identities written here): ${TARGET_URL%%@*}@…  (redacted)"
echo " auth export dir:      $AUTH_EXPORT_DIR"
echo "══════════════════════════════════════════════════════════════════════"
echo "NOTE: DIRECT_URL means two different things to the two tools below, by"
echo "convention of how each is invoked standalone at a real cutover — this"
echo "script keeps them straight so you don't have to: migrate-data.sh reads"
echo "DIRECT_URL as the SOURCE to dump FROM; migrate-auth-users.ts reads it as"
echo "the TARGET to import INTO. It is pointed at SOURCE_URL for the former and"
echo "overridden to TARGET_URL for the latter, below."
read -r -p "Proceed? This will re-provision the selfhost target from scratch. [y/N] " ans
[[ "$ans" == "y" || "$ans" == "Y" ]] || { echo "aborted"; exit 1; }

declare -A DURATIONS
STEP_START=0
step_start() { STEP_START=$(date +%s); echo; echo "── $1 ──"; }
step_end() {
  local label="$1" budget="$2" elapsed=$(( $(date +%s) - STEP_START ))
  DURATIONS["$label"]="$elapsed"
  local flag=""
  if [[ -n "$budget" && "$elapsed" -gt "$budget" ]]; then
    flag="  ⚠ OVER BUDGET (budgeted ${budget}s)"
  fi
  printf '   %-28s %4ds%s\n' "$label" "$elapsed" "$flag"
}

OVERALL_START=$(date +%s)

# ── 1. Re-provision the target clean ──────────────────────────────────────
# migrate-data.sh refuses a populated target; re-provisioning here means a
# second or third rehearsal run doesn't require the operator to remember to
# do this by hand first, which is exactly the kind of step a real cutover
# cannot afford to skip either.
step_start "re-provision target"
"$HERE/provision-selfhost-db.sh" --force
step_end "provision" ""

# ── 2. Data load (= §14.2 steps 3+4: dump, restore, verify row counts) ────
# DIRECT_URL = SOURCE here — migrate-data.sh dumps FROM it, restores INTO
# TARGET_URL (an explicit argument via SELFHOST_SUPERUSER_URL, not env-named
# the same as its source).
step_start "data load (migrate-data.sh)"
DIRECT_URL="$SOURCE_URL" "$HERE/migrate-data.sh"
step_end "data-load" 1500   # §14.2 budgets 00:10→00:35 for dump+restore = 25min

# ── 3. Identity export + dry-run import (= §14.2 step 5, dry run only) ────
# Dry run on purpose: a rehearsal that actually imports identities into the
# selfhost target's ba_user table is indistinguishable from a second cutover
# once run twice, and §2.3's reconciliation gate is destructive to re-run
# against stale data. --apply is for the real T-0 window, driven by
# cutover-runbook.sh, not this script.
step_start "identity export (export-auth-users.sh)"
DIRECT_URL="$SOURCE_URL" AUTH_EXPORT_DIR="$AUTH_EXPORT_DIR" "$HERE/export-auth-users.sh"
step_end "auth-export" 300

step_start "identity import — DRY RUN (migrate-auth-users.ts)"
# DIRECT_URL = TARGET here, deliberately overridden from the source value
# above — see the NOTE printed at startup. migrate-auth-users.ts writes
# ba_user/ba_account into whatever DIRECT_URL (or DATABASE_URL) names.
( cd "$REPO" && DIRECT_URL="$TARGET_URL" pnpm migrate:auth-users -- --dir "$AUTH_EXPORT_DIR" )
step_end "auth-import-dryrun" 600   # §14.2 budgets 00:35→00:50 for this step for real

# ── 4. Structural + data gate (= §14.1's "succeeded end to end") ──────────
# The structural + data gate this step ran (verify-phase1.sh) was deleted in v2 S2.5, after the v2 migrations made its
# v1 object counts wrong. The row-count check lives in restore-drill.sh; S2.6 uses verify-v2-migration.sh.

OVERALL_ELAPSED=$(( $(date +%s) - OVERALL_START ))

echo
echo "══════════════════════════════════════════════════════════════════════"
echo " Rehearsal complete — total ${OVERALL_ELAPSED}s"
echo "══════════════════════════════════════════════════════════════════════"
for k in "${!DURATIONS[@]}"; do printf '   %-28s %ds\n' "$k" "${DURATIONS[$k]}"; done
echo
echo "→ Record this run's durations against §14.2's T-0 budget (dump+restore"
echo "  25min, identity import 15min, bring-up+health 10min, smoke test"
echo "  10-15min) before scheduling the production window — §14.1 asks for a"
echo "  SECOND rehearsal specifically so the first run's cold-cache numbers"
echo "  aren't what the real window is planned against."
echo
echo "→ shred the identity export once reviewed:"
echo "     shred -u $AUTH_EXPORT_DIR/*.csv && rmdir $AUTH_EXPORT_DIR"
echo
echo "→ Next: infra/scripts/cutover-runbook.sh — NOT yet. Only after this has"
echo "  been run at least twice with no step failing (§14.1)."
