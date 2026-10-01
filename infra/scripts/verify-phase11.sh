#!/usr/bin/env bash
#
# Phase 11 — the exit gate (docs/api/migration-to-rest-api.md §14).
#
#   infra/scripts/verify-phase11.sh
#
# Like verify-phase10.sh, this cannot stand up a real cutover — there is no
# real VPS, no real DNS, no real Supabase project to revoke grants on, and no
# app-store account to release a forced update from in this environment (or
# in CI). What it checks is everything that IS checkable without those: the
# three Phase 11 scripts exist, parse, and stay internally consistent with
# each other and with the plan's own 11-step sequence — so a future edit to
# one (renaming a log message, reordering a step) fails loudly here instead
# of silently breaking rollback-cutover.sh's log-based safety check at the
# worst possible time.
#
# Sections:
#   A. The three scripts exist, are executable, parse clean
#   B. cutover-runbook.sh's 11 steps match §14.2's sequence, in order
#   C. cutover-runbook.sh and rollback-cutover.sh agree on the step-9 log phrase
#   D. infra/ is tracked in git (Phase 10 findings §10 — still open as of
#      Phase 11 unless this has since been fixed)
#   E. What this gate explicitly does NOT and CANNOT verify
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
warn() { printf '  \033[33mWARN\033[0m  %s\n' "$1"; }
info() { printf '        %s\n' "$1"; }

printf '\n\033[1mPhase 11 gate — cutover tooling\033[0m\n'

REHEARSE="$HERE/rehearse-cutover.sh"
RUNBOOK="$HERE/cutover-runbook.sh"
ROLLBACK="$HERE/rollback-cutover.sh"

# ===========================================================================
printf '\n\033[1mA. Scripts exist, executable, parse clean\033[0m\n'
# ===========================================================================

for f in "$REHEARSE" "$RUNBOOK" "$ROLLBACK"; do
  name="$(basename "$f")"
  if [[ ! -f "$f" ]]; then
    fail "$name exists"
    continue
  fi
  pass "$name exists"
  [[ -x "$f" ]] && pass "$name is executable" || fail "$name is not executable (chmod +x)"
  if bash -n "$f" 2>/tmp/phase11-parse-err.txt; then
    pass "$name parses clean (bash -n)"
  else
    fail "$name fails to parse"
    sed 's/^/        /' /tmp/phase11-parse-err.txt
  fi
done

# ===========================================================================
printf '\n\033[1mB. cutover-runbook.sh covers all 11 steps of §14.2, in order\033[0m\n'
# ===========================================================================

if [[ -f "$RUNBOOK" ]]; then
  # The step markers are `step N "title"` / `step "N+M" "title"` calls —
  # extracted in file order, not sorted, so a swapped pair of steps fails here.
  mapfile -t found < <(grep -oE '^step [0-9"+]+' "$RUNBOOK" | sed -E 's/^step //; s/"//g')
  expected=(1 2 "3+4" 5 6 7 8 9 10 11)
  if [[ "${#found[@]}" -eq "${#expected[@]}" ]]; then
    ok=1
    for i in "${!expected[@]}"; do
      [[ "${found[$i]}" == "${expected[$i]}" ]] || ok=0
    done
    [[ "$ok" == "1" ]] && pass "11 steps present, in §14.2's order: ${found[*]}" \
                       || fail "step sequence mismatch — found: ${found[*]}, expected: ${expected[*]}"
  else
    fail "expected 10 step markers (3+4 combined per the plan's own numbering), found ${#found[@]}: ${found[*]:-none}"
  fi

  grep -q 'POINT-OF-NO-RETURN' "$RUNBOOK" \
    && pass "step 9 (DNS cutover) has its own distinct confirmation phrase" \
    || fail "step 9 does not require a distinct confirmation phrase — the point of no return needs more friction than 'done'"
else
  fail "cannot check step sequence — $RUNBOOK missing"
fi

# ===========================================================================
printf '\n\033[1mC. Runbook and rollback agree on the step-9 log phrase\033[0m\n'
# ===========================================================================
# This is the integration bug this gate exists to catch: rollback-cutover.sh
# decides reversibility by grepping the runbook's log for a literal string.
# If someone edits that string in cutover-runbook.sh without updating the
# grep in rollback-cutover.sh, rollback silently stops detecting a completed
# DNS cutover — the dangerous direction to be wrong in.

if [[ -f "$RUNBOOK" && -f "$ROLLBACK" ]]; then
  runbook_phrase="$(grep -oE 'STEP 9 done — DNS CUTOVER CONFIRMED[^"]*' "$RUNBOOK" | head -1)"
  rollback_grep="$(grep -oE "grep -q \"STEP 9 done[^\"]*\"" "$ROLLBACK" | sed -E 's/^grep -q "//; s/"$//')"
  if [[ -n "$runbook_phrase" && -n "$rollback_grep" && "$runbook_phrase" == "$rollback_grep"* ]]; then
    pass "rollback-cutover.sh's grep matches a prefix of what cutover-runbook.sh actually logs"
  else
    fail "the step-9 log phrase and rollback's grep for it have drifted apart"
    info "runbook logs:   ${runbook_phrase:-<not found>}"
    info "rollback greps: ${rollback_grep:-<not found>}"
  fi
else
  fail "cannot cross-check — one or both scripts missing"
fi

# ===========================================================================
printf '\n\033[1mD. infra/ tracked in git (phase-10-findings.md §10)\033[0m\n'
# ===========================================================================
# Phase 10 flagged this as open and deliberately did not fix it — "committing
# it is a decision for whoever owns this branch." Still checked here, as a
# WARN not a FAIL, because Phase 11's own deliverables (these three scripts)
# live in the same untracked directory: if infra/ is still never committed,
# this phase's work is exactly as exposed to a lost worktree as Phases 0-10's.

tracked="$(cd "$REPO" && git ls-files infra | wc -l | tr -d ' ')"
if [[ "$tracked" -gt 0 ]]; then
  pass "infra/ is tracked in git ($tracked files)"
else
  warn "infra/ is STILL untracked in git — $REPO/infra, including the three"
  info "scripts this phase just added, exists only in this working tree."
  info "Not a gate failure (Phase 10 findings §10 made this an explicit,"
  info "deliberate non-fix pending the branch owner's decision), but it has"
  info "not been revisited since and it means Phase 11's own tooling is one"
  info "'git clean'/lost-worktree away from gone, with no history to recover."
fi

# ===========================================================================
printf '\n\033[1mE. What this gate does NOT verify\033[0m\n'
# ===========================================================================
info "Running rehearse-cutover.sh end to end (§14.1) — needs a real source"
info "  (production or a seeded replica) and writes to the selfhost target."
info "Running cutover-runbook.sh for real — needs a VPS, DNS, a live"
info "  Supabase project to revoke, and app-store access. Deliberately not"
info "  simulated: a fake pass here would be worse than no check at all."
info "rollback-cutover.sh's --after-dns path producing a correct forward-fix"
info "  or replay decision — that is a judgment call for whoever is on call"
info "  at the time, informed by the two dumps it produces, not something a"
info "  script can get right in the general case."

# ===========================================================================
echo
if [[ "$FAILED" -eq 0 ]]; then
  echo "Phase 11 gate OPEN for what a sandbox can check. The rehearsal, the real"
  echo "T-0 run and a real rollback drill remain to be done against real"
  echo "infrastructure — see section E above."
else
  echo "Phase 11 gate CLOSED — see the FAILs above."
fi
exit $FAILED
