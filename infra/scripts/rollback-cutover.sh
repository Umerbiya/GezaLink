#!/usr/bin/env bash
#
# Phase 11 — rollback (docs/api/migration-to-rest-api.md §14.3):
#
#   "Reversible up to step 9 (DNS): restore Supabase write grants, re-enable
#   Cloudflare crons, revert DNS. After step 9, writes have landed on the new
#   DB and rollback means replaying them back — so treat step 9 as the point
#   of no return and do not cross it with a failing smoke test. Keep a PGDUMP
#   of the new DB taken immediately after step 4 so the delta is bounded."
#
# Two modes, because the two situations need genuinely different handling —
# this script refuses to guess which one applies.
#
#   --before-dns   cutover-runbook.sh's log never reached "STEP 9 done" (i.e.
#                   never confirmed with the POINT-OF-NO-RETURN phrase).
#                   Fully reversible: this script walks the three reversal
#                   actions and verifies each one.
#
#   --after-dns     Step 9 is confirmed in the log. There is no automated
#                   reversal — §14.3 is explicit that it means replaying
#                   deltas back, which is a manual reconciliation against the
#                   specific rows written after cutover, not a generic
#                   script. This mode refuses to pretend otherwise: it dumps
#                   the new DB's current state (for diffing against the
#                   post-step-4 PGDUMP §14.3 says to keep) and prints the
#                   decision the operator actually has to make.
#
# USAGE
#
#   infra/scripts/rollback-cutover.sh --before-dns  --log /path/to/runbook.log
#   infra/scripts/rollback-cutover.sh --after-dns    --log /path/to/runbook.log
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

MODE=""
LOGFILE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --before-dns) MODE=before ;;
    --after-dns) MODE=after ;;
    --log) LOGFILE="$2"; shift ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [[ -z "$MODE" ]]; then
  echo "usage: $0 --before-dns|--after-dns --log <cutover-runbook.sh log file>" >&2
  exit 1
fi
if [[ -z "$LOGFILE" || ! -f "$LOGFILE" ]]; then
  echo "error: --log must point at the cutover-runbook.sh log file from the run being rolled back." >&2
  echo "       Without it, this script has no way to know whether step 9 actually happened." >&2
  exit 1
fi

DNS_CONFIRMED=0
grep -q "STEP 9 done — DNS CUTOVER CONFIRMED" "$LOGFILE" && DNS_CONFIRMED=1

# The log is the source of truth, not the operator's --before-dns/--after-dns
# choice — a confirmed step 9 in the log overrides a mistaken --before-dns,
# because treating an already-irreversible cutover as reversible is the
# dangerous direction to be wrong in.
if [[ "$DNS_CONFIRMED" == "1" && "$MODE" == "before" ]]; then
  echo "REFUSING: $LOGFILE shows STEP 9 (DNS cutover) was confirmed." >&2
  echo "          This is NOT reversible via --before-dns. Re-run with --after-dns." >&2
  exit 1
fi
if [[ "$DNS_CONFIRMED" == "0" && "$MODE" == "after" ]]; then
  echo "NOTE: $LOGFILE does not show STEP 9 as confirmed. --after-dns proceeds" >&2
  echo "      anyway since you asked for it, but double-check this is the right log." >&2
fi

echo "══════════════════════════════════════════════════════════════════════"
echo " Phase 11 rollback — mode: $MODE"
echo " Log consulted: $LOGFILE  (step 9 confirmed: $([[ $DNS_CONFIRMED == 1 ]] && echo yes || echo no))"
echo "══════════════════════════════════════════════════════════════════════"

if [[ "$MODE" == "before" ]]; then
  echo
  echo "Reversal is three manual actions. This script verifies each, it does"
  echo "not have the credentials to perform the first two itself."
  echo
  echo "1. Restore Supabase write grants (undo step 2):"
  echo "     GRANT INSERT, UPDATE, DELETE on all public tables TO anon, authenticated;"
  read -r -p "   Done? [y/N] " a1
  echo
  echo "2. Re-enable whatever actually dispatches the 13 cron jobs against the"
  echo "   OLD project — per cutover-runbook.sh's correction to §14.2 step 1,"
  echo "   that is restarting apps/scheduler pointed back at the OLD api, not"
  echo "   a Cloudflare Cron Trigger (removed in Phase 7; nothing there to"
  echo "   re-enable)."
  read -r -p "   Done? [y/N] " a2
  echo
  echo "3. Revert DNS: gezalink.com / api.gezalink.com back to their pre-cutover"
  echo "   targets."
  read -r -p "   Done? [y/N] " a3
  echo
  if [[ "$a1" =~ ^[Yy]$ && "$a2" =~ ^[Yy]$ && "$a3" =~ ^[Yy]$ ]]; then
    echo "→ All three reversal actions confirmed. Take maintenance mode down"
    echo "  against the OLD stack once you've verified it actually serves"
    echo "  traffic again — don't take the rollback itself on faith."
  else
    echo "→ Rollback incomplete — one or more actions not confirmed done." >&2
    exit 1
  fi
  exit 0
fi

# MODE == after
echo
echo "There is no automated reversal past step 9. §14.3 means replaying"
echo "deltas back, which requires knowing exactly which rows are new since"
echo "cutover — a decision this script cannot make for you."
echo
echo "What this script CAN do: dump the new DB's CURRENT state so you have a"
echo "frozen point to diff against the post-step-4 PGDUMP §14.3 told you to"
echo "keep. If you don't have that PGDUMP, this diff is the only record of"
echo "what changed, and it only starts from NOW — it cannot recover deltas"
echo "already overwritten."
echo
: "${DIRECT_URL:?DIRECT_URL must point at the NEW (post-cutover) database}"
DEST="${ROLLBACK_DUMP_DIR:-${TMPDIR:-/tmp}/gezalink-rollback-$(date -u +%Y%m%dT%H%M%SZ)}"
DEST="$(realpath -m "$DEST")"
if [[ "$DEST" == "$REPO" || "$DEST" == "$REPO"/* ]]; then
  echo "refusing: $DEST is inside the repository." >&2
  exit 1
fi
mkdir -p "$DEST"; chmod 700 "$DEST"
echo "→ dumping current new-DB state to $DEST/post-rollback-decision.dump"
pg_dump "$DIRECT_URL" --no-owner --no-acl --schema=public -Fc \
  -f "$DEST/post-rollback-decision.dump"
chmod 600 "$DEST/post-rollback-decision.dump"

echo
echo "→ Decision now required of a human, not this script:"
echo "  a) Forward-fix on the new DB (most cutovers past step 9 go this way —"
echo "     the new DB is the source of truth; fix forward, don't unwind)."
echo "  b) Reconstruct the OLD DB's state by replaying the delta between the"
echo "     pre-cutover PGDUMP and this dump, then revert DNS. Only sane if"
echo "     the write volume since step 9 is small and well-understood."
echo "  Neither path is safe to automate generically — the right one depends"
echo "  on what actually happened in the between-steps window, which only a"
echo "  human reviewing $LOGFILE and the two dumps can judge."
