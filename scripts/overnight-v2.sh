#!/usr/bin/env bash
set -euo pipefail

# Stop before this item so unattended runs never touch production.
# Change to "NONE" only if you want it to run all the way through S7.6.
# S2.6 already shipped to production (commit 4b8f8c4) and isn't in the queue
# below any more, so stop before Stage 7 (the launch/production stage) by default.
STOP_BEFORE="${STOP_BEFORE:-S7.1}"

MAX_TURNS="${MAX_TURNS:-80}"
RATE_LIMIT_SLEEP="${RATE_LIMIT_SLEEP:-900}" # 15 min wait on usage limit
RATE_LIMIT_MAX_RETRIES="${RATE_LIMIT_MAX_RETRIES:-6}" # give up after ~1.5h of retries, not forever
LOG_DIR="logs/overnight_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$LOG_DIR"

# Items that couldn't proceed get logged here and skipped rather than halting
# the whole run; "ID|TYPE|reason" one per line.
BLOCKED_FILE="$LOG_DIR/blocked.txt"
: > "$BLOCKED_FILE"

# Ordered queue: "ID|PLAN_FILE|TYPE"
QUEUE=(
  "3|docs/nov_30/implementation_plan/stage-3-listings-core.md|gate"

  "S4.2|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "S4.3|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "S4.4|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "S4.5|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "S4.6|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "S4.7|docs/nov_30/implementation_plan/stage-4-monetization.md|phase"
  "4|docs/nov_30/implementation_plan/stage-4-monetization.md|gate"

  "S5.1|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "S5.2|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "S5.3|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "S5.4|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "S5.5|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "S5.6|docs/nov_30/implementation_plan/stage-5-engagement.md|phase"
  "5|docs/nov_30/implementation_plan/stage-5-engagement.md|gate"

  "S6.1|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.2|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.3|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.4|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.5|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "S6.6|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|phase"
  "6|docs/nov_30/implementation_plan/stage-6-admin-and-experience.md|gate"

  "S7.1|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "S7.2|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "S7.3|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "S7.4|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "S7.5|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "S7.6|docs/nov_30/implementation_plan/stage-7-launch.md|phase"
  "7|docs/nov_30/implementation_plan/stage-7-launch.md|gate"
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
First check whether $id has a hard prerequisite (an earlier phase or stage gate it builds on directly) that is
NOT YET complete (no \`Phase-Done: <id>\` / \`Gate-Passed: <id>\` trailer for it in \`git log\`). If $id genuinely
cannot be done correctly without that prerequisite, do NOT attempt partial or guessed work and do NOT fake the
prerequisite — commit nothing, state clearly in your final message which prerequisite is missing, end your final
message with \`Phase-Blocked: $id\`, and exit. This lets the overnight runner skip $id and move on to try other,
independent phases instead of stalling the whole run.
Run all relevant typechecks, linters, and tests for $id and fix any failures before committing.
When $id is fully complete and verified:
1. Run \`pnpm v2:status\` if needed, or stage all your changes.
2. Create a git commit with the trailer on the last line:
   Phase-Done: $id
3. Do NOT start the next phase.
If you hit any other genuine blocker that requires human action, commit nothing, end your final message with
\`Phase-Blocked: $id\`, explain the blocker clearly, and exit.
EOF
  else
    cat <<EOF
Read $plan and execute the Stage $id exit gate checks completely.
Run every required gate script, test suite, build, and verification listed for the Stage $id exit gate.
Fix any regressions discovered by the gate.
If the exit gate requires phases that are not yet complete (no \`Phase-Done\` trailer for them in \`git log\`) and
cannot be satisfied without them, do NOT fake the gate passing — commit nothing, end your final message with
\`Gate-Blocked: $id\`, explain which phases are missing, and exit, so the runner can come back to this gate later.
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

  # Retry loop for Claude usage/rate limits, capped so a single stuck item
  # can't sleep-loop forever and block the rest of the queue all night.
  RATE_LIMIT_RETRIES=0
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
      RATE_LIMIT_RETRIES=$((RATE_LIMIT_RETRIES + 1))
      if [[ $RATE_LIMIT_RETRIES -ge $RATE_LIMIT_MAX_RETRIES ]]; then
        log "Rate/usage limit still hit after $RATE_LIMIT_RETRIES retries on $LABEL. Giving up on it for now."
        break
      fi
      log "Rate/usage limit hit during $LABEL (attempt $RATE_LIMIT_RETRIES/$RATE_LIMIT_MAX_RETRIES). Sleeping ${RATE_LIMIT_SLEEP}s before retrying..."
      sleep "$RATE_LIMIT_SLEEP"
      continue
    fi
    break
  done

  # Any failure past this point is logged and skipped, not fatal: the goal
  # of an overnight run is maximum progress, not strict in-order completion.
  if [[ $EXIT_CODE -ne 0 ]]; then
    log "BLOCKED: Claude exited with code $EXIT_CODE on $LABEL. Skipping to the next item. See $PHASE_LOG."
    echo "$ID|$TYPE|claude exited $EXIT_CODE" >> "$BLOCKED_FILE"
    continue
  fi

  # Verify the trailer was actually committed before moving on
  if ! is_completed "$ID" "$TYPE"; then
    log "BLOCKED: $LABEL finished without committing its completion trailer. Skipping to the next item. See $PHASE_LOG."
    echo "$ID|$TYPE|no completion trailer" >> "$BLOCKED_FILE"
    continue
  fi

  # Refresh status tracker
  pnpm v2:status || true
  if ! git diff --quiet; then
    git add -A
    git commit -m "chore(v2): update status tracker after $ID" --no-verify || true
  fi

  log "DONE $TYPE $ID."
done

log "Queue finished."
if [[ -s "$BLOCKED_FILE" ]]; then
  log "The following items were blocked and skipped — review and rerun the script to retry them:"
  while IFS='|' read -r bid btype breason; do
    log "  - $btype $bid ($breason)"
  done < "$BLOCKED_FILE"
else
  log "All queued phases completed with nothing blocked!"
fi