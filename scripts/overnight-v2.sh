#!/usr/bin/env bash
set -euo pipefail

# Stop before this item so unattended runs never touch production.
# Change to "NONE" only if you want it to run all the way through S7.6.
STOP_BEFORE="${STOP_BEFORE:-S2.6}"

MAX_TURNS="${MAX_TURNS:-80}"
RATE_LIMIT_SLEEP="${RATE_LIMIT_SLEEP:-900}" # 15 min wait on usage limit
LOG_DIR="logs/overnight_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$LOG_DIR"

# Ordered queue: "ID|PLAN_FILE|TYPE"
QUEUE=(
  "S0.5|implementation_plan/stage-0-foundations.md|phase"
  "S0.6|implementation_plan/stage-0-foundations.md|phase"
  "0|implementation_plan/stage-0-foundations.md|gate"

  "S1.1|implementation_plan/stage-1-decommission.md|phase"
  "S1.2|implementation_plan/stage-1-decommission.md|phase"
  "S1.3|implementation_plan/stage-1-decommission.md|phase"
  "S1.4|implementation_plan/stage-1-decommission.md|phase"
  "S1.5|implementation_plan/stage-1-decommission.md|phase"
  "S1.6|implementation_plan/stage-1-decommission.md|phase"
  "1|implementation_plan/stage-1-decommission.md|gate"

  "S2.1|implementation_plan/stage-2-data-model.md|phase"
  "S2.2|implementation_plan/stage-2-data-model.md|phase"
  "S2.3|implementation_plan/stage-2-data-model.md|phase"
  "S2.4|implementation_plan/stage-2-data-model.md|phase"
  "S2.5|implementation_plan/stage-2-data-model.md|phase"
  "S2.6|implementation_plan/stage-2-data-model.md|phase"
  "2|implementation_plan/stage-2-data-model.md|gate"

  "S3.1|implementation_plan/stage-3-listings-core.md|phase"
  "S3.2|implementation_plan/stage-3-listings-core.md|phase"
  "S3.3|implementation_plan/stage-3-listings-core.md|phase"
  "S3.4|implementation_plan/stage-3-listings-core.md|phase"
  "S3.5|implementation_plan/stage-3-listings-core.md|phase"
  "S3.6|implementation_plan/stage-3-listings-core.md|phase"
  "3|implementation_plan/stage-3-listings-core.md|gate"

  "S4.1|implementation_plan/stage-4-monetization.md|phase"
  "S4.2|implementation_plan/stage-4-monetization.md|phase"
  "S4.3|implementation_plan/stage-4-monetization.md|phase"
  "S4.4|implementation_plan/stage-4-monetization.md|phase"
  "S4.5|implementation_plan/stage-4-monetization.md|phase"
  "S4.6|implementation_plan/stage-4-monetization.md|phase"
  "S4.7|implementation_plan/stage-4-monetization.md|phase"
  "4|implementation_plan/stage-4-monetization.md|gate"

  "S5.1|implementation_plan/stage-5-engagement.md|phase"
  "S5.2|implementation_plan/stage-5-engagement.md|phase"
  "S5.3|implementation_plan/stage-5-engagement.md|phase"
  "S5.4|implementation_plan/stage-5-engagement.md|phase"
  "S5.5|implementation_plan/stage-5-engagement.md|phase"
  "S5.6|implementation_plan/stage-5-engagement.md|phase"
  "5|implementation_plan/stage-5-engagement.md|gate"

  "S6.1|implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.2|implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.3|implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.4|implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.5|implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.6|implementation_plan/stage-6-admin-and-experience.md|phase"
  "6|implementation_plan/stage-6-admin-and-experience.md|gate"

  "S7.1|implementation_plan/stage-7-launch.md|phase"
  "S7.2|implementation_plan/stage-7-launch.md|phase"
  "S7.3|implementation_plan/stage-7-launch.md|phase"
  "S7.4|implementation_plan/stage-7-launch.md|phase"
  "S7.5|implementation_plan/stage-7-launch.md|phase"
  "S7.6|implementation_plan/stage-7-launch.md|phase"
  "7|implementation_plan/stage-7-launch.md|gate"
)

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_DIR/master.log"
}

is_completed() {
  local id="$1"
  local type="$2"
  if [[ "$type" == "phase" ]]; then
    git log --grep="Phase-Done:.*${id}\b" -n 1 --pretty=%H | grep -q .
  else
    git log --grep="Gate-Passed:.*${id}\b" -n 1 --pretty=%H | grep -q .
  fi
}

build_prompt() {
  local id="$1"
  local plan="$2"
  local type="$3"

  if [[ "$type" == "phase" ]]; then
    cat <<EOF
Read $plan and implement ONLY phase $id completely.
Note: if $id already has partial commits in git log, inspect them first and finish the remaining work cleanly.
Run all relevant typechecks, linters, and tests for $id and fix any failures before committing.
When $id is fully complete and verified:
1. Run \`pnpm v2:status\` if needed, or stage all your changes.
2. Create a git commit with the trailer on the last line:
   Phase-Done: $id
3. Do NOT start the next phase.
If you hit a genuine blocker that requires human action, commit nothing or use \`Phase-Blocked: $id\`, explain the blocker clearly, and exit.
EOF
  else
    cat <<EOF
Read $plan and execute the Stage $id exit gate checks completely.
Run every required gate script, test suite, build, and verification listed for the Stage $id exit gate.
Fix any regressions discovered by the gate.
When every Stage $id exit gate criterion passes:
1. Create a git commit (use \`git commit --allow-empty\` if no files changed) with the trailer on the last line:
   Gate-Passed: $id
2. Do NOT start Stage $((id + 1)).
If a gate check fails and cannot be fixed automatically, explain why clearly and do NOT add the Gate-Passed trailer.
EOF
  fi
}

for entry in "${QUEUE[@]}"; do
  IFS='|' read -r ID PLAN TYPE <<< "$entry"

  if [[ "$ID" == "$STOP_BEFORE" ]]; then
    log "Reached safety stop ($STOP_BEFORE). Halting cleanly for manual review."
    exit 0
  fi

  if is_completed "$ID" "$TYPE"; then
    log "SKIP $TYPE $ID (already marked complete in git history)."
    continue
  fi

  LABEL="${TYPE}_${ID}"
  PHASE_LOG="$LOG_DIR/${LABEL}.log"
  PROMPT="$(build_prompt "$ID" "$PLAN" "$TYPE")"

  log "========================================"
  log "START $TYPE $ID ($PLAN)"
  log "========================================"

  # Retry loop for Claude usage/rate limits
  while true; do
    set +e
    claude -p "$PROMPT" \
      --dangerously-skip-permissions \
      --max-turns "$MAX_TURNS" \
      --output-format text \
      2>&1 | tee "$PHASE_LOG"
    EXIT_CODE=${PIPESTATUS[0]}
    set -e

    if grep -qiE "rate limit|usage limit|overloaded|429|hit your limit" "$PHASE_LOG"; then
      log "Rate/usage limit hit during $LABEL. Sleeping ${RATE_LIMIT_SLEEP}s before retrying..."
      sleep "$RATE_LIMIT_SLEEP"
      continue
    fi
    break
  done

  if [[ $EXIT_CODE -ne 0 ]]; then
    log "ERROR: Claude exited with code $EXIT_CODE on $LABEL. Stopping."
    exit "$EXIT_CODE"
  fi

  # Verify the trailer was actually committed before moving on
  if ! is_completed "$ID" "$TYPE"; then
    log "STOP: $LABEL finished without committing its completion trailer. Check $PHASE_LOG."
    exit 1
  fi

  # Refresh status tracker
  pnpm v2:status || true
  if ! git diff --quiet; then
    git add -A
    git commit -m "chore(v2): update status tracker after $ID" --no-verify || true
  fi

  log "DONE $TYPE $ID."
done

log "All queued phases completed!"