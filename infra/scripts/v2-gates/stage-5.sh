#!/usr/bin/env bash
# v2 stage 5 gate checks (engagement). Called by infra/scripts/verify-v2-stage.sh 5; the exit code is the verdict.
# Helpers (pass/fail/summary) are in lib.sh; STAGE and REPO are exported.
#
# The exit-gate boxes (docs/nov_30/implementation_plan/stage-5-engagement.md):
#   1  two devices: chat in real time web <-> mobile; offer -> counter -> accept -> Under offer -> Rented; a viewing
#      requested, confirmed, reminded, completed.
#   2  block, report and rate limits; a moderator reads only reported threads (audited).
#   3  push and email digests delivered; preferences respected.
#   4  the v1 offer, showing, appointment and inquiry RPCs removed after the compatibility window (S7.3).
#   5  flags v2_messaging, v2_offers, v2_viewings, v2_phone_reveal on in production; stage_5_status.md written.
#
# Like stage-4.sh this checks what the tree can prove: the migrations, the doors, the tests that carry each box, the
# crons, the screens, and that nothing turns a flag on by default. Boxes 1 and 3 (two devices, delivery) and the
# production half of box 5 are only provable on a deployed environment: docs/dec_13/release_runbook.md Part C.

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "${REPO:?REPO is exported by verify-v2-stage.sh}" || exit 1

MIG=packages/database/prisma/migrations
have() { [[ -e "$1" ]] && pass "$2" || fail "$2 ($1 is missing)"; }
has()  { grep -qE "$2" "$1" 2>/dev/null && pass "$3" || fail "$3 (no match for $2 in $1)"; }

for m in v2_messaging v2_offers v2_viewings v2_contact_analytics v2_notifications; do
  ls -d "$MIG"/*_"$m" >/dev/null 2>&1 && pass "migration *_$m exists" || fail "migration *_$m is missing"
done

ALLSQL="$(cat "$MIG"/*/migration.sql)"
for fn in _open_conversation _send_message _conversation_sync _moderation_read_conversation _submit_offer _counter_offer \
          _accept_offer _decline_offer _withdraw_offer _rescind_offer _expire_offers _request_viewing _confirm_viewing \
          _reschedule_viewing _cancel_viewing _finish_viewing _viewing_tick _reveal_phone _notification_allowed; do
  grep -q "FUNCTION public.$fn" <<<"$ALLSQL" && pass "SQL door $fn is defined" || fail "SQL door $fn is not defined in any migration"
done
for e in conversation offer viewing; do
  grep -qE "\('$e', 'enforce'\)" <<<"$ALLSQL" && pass "guard entity '$e' is seeded 'enforce'" || fail "guard entity '$e' is not seeded 'enforce'"
done

E=packages/api/src/modules/engagement/__tests__
have $E/conversations.db.test.ts "box 1, 2: conversations.db.test.ts (threads, block, report, staff read only on a report, limits)"
have $E/offers.db.test.ts "box 1: offers.db.test.ts (counter, accept -> under_offer, rescind, expiry)"
have $E/viewings.db.test.ts "box 1: viewings.db.test.ts (request, confirm, reschedule, outcome, the location gate)"
have $E/contact.db.test.ts "phone reveal: contact.db.test.ts"
have $E/digest.db.test.ts "box 3: digest.db.test.ts"
have packages/api/src/modules/notifications/__tests__/notifications.db.test.ts "box 3: notifications.db.test.ts (preferences, locked categories)"

for job in message-digest offer-expiry viewing-reminder stats-rollup; do
  has apps/scheduler/src/schedule.ts "job\('$job'\)" "scheduler runs $job"
done

P='apps/portal/src/app/[locale]/(public)/(member)'
have "$P/inbox" "portal /inbox exists"
have "$P/offers" "portal /offers exists"
have "$P/viewings" "portal /viewings exists"
have marketplace-app/src/app/inbox "app inbox screens exist"
have marketplace-app/src/app/viewings "app viewings screens exist"
have marketplace-app/src/app/offers "app offers screens exist"
have apps/api/src/realtime/authorize.ts "realtime topic authorization exists"
have apps/api/src/jobs "apps/api jobs (message.push, notification.send) exist"

# nothing turns a flag on by default
if grep -qiE "INSERT INTO (public\.)?feature_flags[^;]*(true|'t')" <<<"$ALLSQL"; then
  fail "a migration seeds a feature flag as enabled"
else
  pass "no migration seeds a feature flag as enabled"
fi
for k in v2_messaging v2_offers v2_viewings v2_phone_reveal; do
  has packages/core-sdk/src/feature-flags/index.ts "'$k'" "flag $k is declared"
done

[[ -s docs/nov_30/stage_5_status.md ]] && pass "docs/nov_30/stage_5_status.md exists" || fail "docs/nov_30/stage_5_status.md is missing"

info "NOT checkable from this checkout (a deployed environment; dec-13 release_runbook.md Part C):"
info "  - box 1: chat between a browser and a phone in real time; the offer and viewing flows clicked end to end"
info "  - box 3: a push and an email digest actually delivered (staging has Mailpit only, push is blocked by design)"
info "  - box 4: removing the v1 RPC stubs is S7.3, after the compatibility window; they answer 410 until then"
info "  - box 5: flags on in PRODUCTION is the release (R5.6), not a staging check"

summary
