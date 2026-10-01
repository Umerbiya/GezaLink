#!/usr/bin/env bash
#
# Phase 11 — the production cutover runbook (docs/api/migration-to-rest-api.md
# §14.2, the T-0 (~2 hours) sequence). Encodes the 11 steps as an ordered,
# checkpointed sequence so none gets skipped or reordered under pressure, and
# so the "real durations" §14.1 asks the rehearsal to produce get measured on
# this run too, automatically, instead of relying on someone remembering to
# start a stopwatch.
#
# WHAT THIS SCRIPT DOES AND DOES NOT DO
#
# Five of the eleven steps are real actions outside this repository's reach —
# flipping maintenance mode, revoking Supabase grants in its dashboard, DNS,
# a mobile forced-update release — and this script cannot and must not try to
# fake them. For those it prints the exact action required and the exact
# verification command, then WAITS for the operator to type "done" before
# logging the timestamp and moving on. For the three steps that are just this
# repo's own already-built scripts (dump+restore, identity import, bring-up)
# it runs them for real, because running them by hand from a different
# terminal while this script sits idle would defeat the one thing this script
# adds: one timestamped log of what actually happened, in order, with no gaps.
#
# Step 9 (DNS cutover) is explicitly the point of no return (§14.3: "After
# step 9, writes have landed on the new DB and rollback means replaying them
# back"). This script makes that fact impossible to miss: it is the only step
# with its own separate, uppercase confirmation phrase, and the log line for
# it is the one line infra/scripts/rollback-cutover.sh checks for to refuse
# running in --before-dns mode after the fact.
#
# USAGE
#
#   infra/scripts/cutover-runbook.sh --confirm-production
#
# Refuses to run at all without that flag, and then still requires typing the
# literal word CUTOVER at the first prompt. Both gates exist because this
# script's own log file is the production cutover record — there is no
# "just trying it out" mode.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

if [[ "${1:-}" != "--confirm-production" ]]; then
  echo "This runs the PRODUCTION cutover runbook (§14.2). Re-run with:" >&2
  echo "  infra/scripts/cutover-runbook.sh --confirm-production" >&2
  echo "Only after infra/scripts/rehearse-cutover.sh has succeeded end to end" >&2
  echo "at least twice (§14.1) — this script does not check that for you." >&2
  exit 1
fi

LOGDIR="${CUTOVER_LOG_DIR:-${TMPDIR:-/tmp}/gezalink-cutover-$(date -u +%Y%m%dT%H%M%SZ)}"
LOGDIR="$(realpath -m "$LOGDIR")"
if [[ "$LOGDIR" == "$REPO" || "$LOGDIR" == "$REPO"/* ]]; then
  echo "refusing: $LOGDIR is inside the repository — the cutover log must not land in git." >&2
  exit 1
fi
mkdir -p "$LOGDIR"; chmod 700 "$LOGDIR"
LOG="$LOGDIR/runbook.log"
: > "$LOG"

log() { printf '%s  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" | tee -a "$LOG"; }

echo "══════════════════════════════════════════════════════════════════════"
echo " GEZALINK PRODUCTION CUTOVER — §14.2"
echo " Log: $LOG"
echo "══════════════════════════════════════════════════════════════════════"
read -r -p "Type CUTOVER to begin: " confirm
[[ "$confirm" == "CUTOVER" ]] || { echo "aborted — did not match"; exit 1; }
log "CUTOVER CONFIRMED by operator"

T0=$(date +%s)
elapsed() { echo "$(( $(date +%s) - T0 ))s since T-0"; }

step() {
  local n="$1" title="$2"
  echo
  echo "── Step $n/11 — $title ──  ($(elapsed))"
}

wait_done() {
  local prompt="$1"
  while true; do
    read -r -p "$prompt [type: done] " a
    [[ "$a" == "done" ]] && return 0
    echo "  (waiting for 'done')"
  done
}

run_logged() { # run_logged "description" cmd...
  local desc="$1"; shift
  log "START  $desc"
  if "$@" 2>&1 | tee -a "$LOG"; then
    log "OK     $desc"
  else
    log "FAILED $desc"
    echo
    echo "A command failed. See $LOG. The runbook does not auto-rollback —"
    echo "decide using §14.3 (infra/scripts/rollback-cutover.sh) and the"
    echo "current step number above."
    exit 1
  fi
}

# ─────────────────────────── Step 1 ────────────────────────────────────────
step 1 "Maintenance mode on; stop the scheduled jobs"
echo "Manual actions:"
echo "  1. Flip the maintenance-mode page in front of gezalink.com / api.gezalink.com."
echo "  2. Stop apps/scheduler (the node-cron process dispatching all 13 jobs)."
echo
echo "CORRECTION to §14.2 as written: it says 'Cloudflare Cron Triggers"
echo "disabled' — that dispatch table was removed in Phase 7 along with the"
echo "rest of the Cloudflare Workers deploy. There is nothing Cloudflare-side"
echo "left to disable. The equivalent live job dispatcher is apps/scheduler;"
echo "stop that process (or its container) instead. The one Supabase-side"
echo "pg_cron job was already unscheduled in Phase 9 — cron.job is empty."
wait_done "Maintenance mode is on AND apps/scheduler is stopped?"
log "STEP 1 done — maintenance mode on, scheduler stopped"

# ─────────────────────────── Step 2 ────────────────────────────────────────
step 2 "Supabase project → read-only"
echo "Manual action (Supabase dashboard or SQL, against the OLD project):"
echo "  revoke INSERT, UPDATE, DELETE on all public tables from anon, authenticated;"
echo "  leave SELECT alone so smoke-testing against the OLD project, if needed"
echo "  for comparison, still works read-only."
wait_done "Write grants revoked on the Supabase project?"
log "STEP 2 done — Supabase project read-only"

# ─────────────────────────── Step 3+4 ──────────────────────────────────────
step "3+4" "Final dump; restore into the VPS; verify row counts; advance sequences"
echo "Automated: infra/scripts/migrate-data.sh"
echo "  DIRECT_URL must point at the OLD project (source) for this invocation."
read -r -p "DIRECT_URL is set to the OLD project? [y/N] " ok
[[ "$ok" == "y" || "$ok" == "Y" ]] || { log "ABORTED at step 3+4 — operator declined"; exit 1; }
run_logged "migrate-data.sh (dump + restore + row-count verify)" "$HERE/migrate-data.sh"

# ─────────────────────────── Step 5 ────────────────────────────────────────
step 5 "Run migrate-auth-users.ts; verify zero profiles without an identity"
echo "Export fresh (a Phase 0/rehearsal copy is stale by cutover — see the"
echo "script's own header) and import with --apply."
read -r -p "AUTH_EXPORT_DIR to use (outside the repo): " export_dir
[[ -n "$export_dir" ]] || { log "ABORTED at step 5 — no export dir given"; exit 1; }
run_logged "export-auth-users.sh" env AUTH_EXPORT_DIR="$export_dir" "$HERE/export-auth-users.sh"
echo "DIRECT_URL must now point at the NEW VPS (target) — this is the"
echo "overload §14.1's rehearsal script documents: same env var name, the"
echo "opposite role, because this step writes into the database the"
echo "previous step just restored into."
read -r -p "DIRECT_URL re-pointed at the NEW VPS? [y/N] " ok2
[[ "$ok2" == "y" || "$ok2" == "Y" ]] || { log "ABORTED at step 5 — operator declined"; exit 1; }
run_logged "migrate-auth-users.ts --apply" bash -c "cd '$REPO' && pnpm migrate:auth-users -- --dir '$export_dir' --apply"

# ─────────────────────────── Step 6 ────────────────────────────────────────
step 6 "Bring up api + portal + scheduler; /health green"
echo "Automated: docker compose -f infra/docker-compose.prod.yml up -d"
run_logged "compose up" docker compose -f "$REPO/infra/docker-compose.prod.yml" up -d
echo "Polling health endpoints for up to 60s…"
ok_health=0
for _ in $(seq 1 30); do
  a=$(curl -fsS -o /dev/null -w '%{http_code}' "${API_HEALTH_URL:-http://localhost:4000/health}" 2>/dev/null || echo 000)
  p=$(curl -fsS -o /dev/null -w '%{http_code}' "${PORTAL_HEALTH_URL:-http://localhost:3000/api/health}" 2>/dev/null || echo 000)
  if [[ "$a" == "200" && "$p" == "200" ]]; then ok_health=1; break; fi
  sleep 2
done
if [[ "$ok_health" == "1" ]]; then
  log "STEP 6 done — api /health and portal /api/health both 200"
else
  log "STEP 6 FAILED — health endpoints not both green within 60s (api=$a portal=$p)"
  echo "Set API_HEALTH_URL / PORTAL_HEALTH_URL if these aren't on localhost." >&2
  exit 1
fi

# ─────────────────────────── Step 7 ────────────────────────────────────────
step 7 "Smoke test: staff login, admin dashboard, public search, listing detail, image load"
echo "These need a human exercising the real UI against the new stack — not"
echo "something this script can click through."
wait_done "All five smoke checks passed against the NEW stack?"
log "STEP 7 done — web smoke test passed"

# ─────────────────────────── Step 8 ────────────────────────────────────────
step 8 "Smoke test mobile against production API using a TestFlight/internal build"
wait_done "Mobile smoke test against the NEW api.gezalink.com passed?"
log "STEP 8 done — mobile smoke test passed"

# ─────────────────────────── Step 9 — POINT OF NO RETURN ──────────────────
step 9 "DNS cutover — gezalink.com + api.gezalink.com → VPS"
echo
echo "⚠⚠⚠  POINT OF NO RETURN  ⚠⚠⚠"
echo "After this step, writes land on the new database. §14.3: rollback from"
echo "here means replaying deltas back, not flipping DNS again. Do not cross"
echo "this if step 7 or 8 above did not actually pass."
read -r -p "Type POINT-OF-NO-RETURN to confirm DNS has been cut over: " dns_confirm
[[ "$dns_confirm" == "POINT-OF-NO-RETURN" ]] || { log "ABORTED before step 9 — DNS not cut, still reversible"; exit 1; }
log "STEP 9 done — DNS CUTOVER CONFIRMED — PAST THE POINT OF NO RETURN"
echo "→ Take the post-cutover PGDUMP now, per §14.3: 'Keep a PGDUMP of the new"
echo "  DB taken immediately after step 4 so the delta is bounded.' If that"
echo "  wasn't taken right after step 4, take one now before more writes land."

# ─────────────────────────── Step 10 ───────────────────────────────────────
step 10 "Maintenance mode off; watch logs, Sentry, Postgres connections for 30 min"
wait_done "Maintenance mode is off?"
log "STEP 10 done — maintenance mode off, entering 30-minute watch"
echo "Watch now. This script does not wait out the 30 minutes for you —"
echo "stay on logs/Sentry/connection count. Re-run is not needed; just watch."

# ─────────────────────────── Step 11 ───────────────────────────────────────
step 11 "Release the mobile forced update"
wait_done "Forced update released to both stores?"
log "STEP 11 done — forced update released"

TOTAL=$(( $(date +%s) - T0 ))
echo
echo "══════════════════════════════════════════════════════════════════════"
echo " CUTOVER COMPLETE — total $(($TOTAL/60))m $(($TOTAL%60))s"
echo " Log: $LOG"
echo "══════════════════════════════════════════════════════════════════════"
echo "→ T+1 → T+30 (§14.2): daily error rate / p95 / connections / backups /"
echo "  cron completion, and mobile adoption of the forced update."
echo "→ Day 30: delete the Supabase project — ONLY after confirming a"
echo "  restorable local copy of its final dump exists."
