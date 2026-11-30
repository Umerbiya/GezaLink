# Shared helpers for infra/scripts/verify-v2-stage.sh and the per-stage hooks
# (infra/scripts/v2-gates/stage-<N>.sh). Source it; do not execute it.
#
#   pass|fail|warn|skip|info <message>
#   summary     print the tally and `exit 1` if anything failed, else `exit 0`
#
# A hook that wants the same output style:
#
#   . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
#   pass "something true"
#   summary
#
# A hook that only needs an exit code can ignore this file. The runner exports
# STAGE and REPO to every hook.

GATE_FAILED=0
GATE_PASSED=0
GATE_WARNED=0
GATE_SKIPPED=0
GATE_FAILURES=()

pass() { GATE_PASSED=$((GATE_PASSED + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { GATE_FAILED=1; GATE_FAILURES+=("$1"); printf '  \033[31mFAIL\033[0m  %s\n' "$1"; }
warn() { GATE_WARNED=$((GATE_WARNED + 1)); printf '  \033[33mWARN\033[0m  %s\n' "$1"; }
skip() { GATE_SKIPPED=$((GATE_SKIPPED + 1)); printf '  \033[33mSKIP\033[0m  %s\n' "$1"; }
info() { printf '        %s\n' "$1"; }

summary() {
  printf '\n%s passed, %s warning(s), %s skipped, %s failed\n' \
    "$GATE_PASSED" "$GATE_WARNED" "$GATE_SKIPPED" "${#GATE_FAILURES[@]}"
  if [[ "$GATE_FAILED" -ne 0 ]]; then
    printf '\033[31mFAILED:\033[0m\n'
    printf '  - %s\n' "${GATE_FAILURES[@]}"
    exit 1
  fi
  exit 0
}
