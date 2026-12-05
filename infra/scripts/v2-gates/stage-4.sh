#!/usr/bin/env bash
# v2 stage 4 gate checks (monetization). Called by infra/scripts/verify-v2-stage.sh 4;
# the exit code is the verdict. Helpers (pass/fail/summary) are in lib.sh; REPO is exported.
#
# The exit-gate boxes (docs/nov_30/implementation_plan/stage-4-monetization.md):
#   1  enforce on: posting fee -> receipt -> Finance confirm -> review -> live; reject -> resubmit; expiry.
#   2  boosts: purchase and credit spend for Premium, Featured and Refresh; placement in search and home.
#   3  subscription lifecycle with a shifted clock: subscribe -> credits -> renewal -> past_due -> lapse.
#   4  double confirm creates exactly one set of entitlements.
#   5  invoices numbered without gaps; PDF correct in en and am.
#   6  flags still off in production, billing_enforce false; stage_4_status.md written.
#
# The database-backed suites that prove boxes 1-5 run in section B of verify-v2-stage.sh (zero skips
# allowed). This hook checks what the tree can prove for each box: the migrations, the doors, the
# tests that carry the box, the crons, the screens, and that nothing turns billing on by default. What
# only a deployed environment can show is printed as a reminder, never as a pass.

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "${REPO:?REPO is exported by verify-v2-stage.sh}" || exit 1

MIG=packages/database/prisma/migrations
have() { [[ -e "$1" ]] && pass "$2" || fail "$2 ($1 is missing)"; }
has()  { grep -qE "$2" "$1" 2>/dev/null && pass "$3" || fail "$3 (no match for $2 in $1)"; }

# --- migrations, one per phase ----------------------------------------------------------------------
for m in v2_catalog_plans v2_orders_payments v2_entitlements v2_posting_fee_flow v2_listing_boosts v2_subscriptions v2_invoices; do
  ls -d "$MIG"/*_"$m" >/dev/null 2>&1 && pass "migration *_$m exists" || fail "migration *_$m is missing"
done

# --- the SQL doors (box 1, 2, 3, 4) -----------------------------------------------------------------
ALLSQL="$(cat "$MIG"/*/migration.sql)"
for fn in _move_order _attach_order_listings _mint_order_entitlements _consume_listing_slot _consume_boost _apply_boost \
          _cancel_my_boost _boost_tick _subscription_tick _apply_order_subscriptions _issue_invoice _expire_orders; do
  grep -q "FUNCTION public.$fn" <<<"$ALLSQL" && pass "SQL door $fn is defined" || fail "SQL door $fn is not defined in any migration"
done
for e in order entitlement boost subscription; do
  grep -qE "\('$e', 'enforce'\)" <<<"$ALLSQL" && pass "guard entity '$e' is seeded 'enforce'" || fail "guard entity '$e' is not seeded 'enforce'"
done

# --- the tests that carry each box ---------------------------------------------------------------------
have packages/api/src/modules/listings/__tests__/posting-fee-flow.db.test.ts "box 1: posting-fee-flow.db.test.ts (fee, reject, resubmit, expiry, renewal)"
have packages/api/src/modules/billing/__tests__/boosts.db.test.ts "box 2: boosts.db.test.ts (apply, cancel, queue, expire, buy)"
have packages/api/src/public/__tests__/search-ranking.db.test.ts "box 2: search-ranking.db.test.ts (Premium strip, Featured shelf, sorts)"
have packages/api/src/modules/billing/__tests__/subscriptions.db.test.ts "box 3: subscriptions.db.test.ts (clock-shifted lifecycle)"
have packages/api/src/modules/billing/__tests__/double-confirm.db.test.ts "box 4: double-confirm.db.test.ts (two real connections, one set of entitlements)"
have packages/api/src/modules/billing/__tests__/invoices-concurrency.db.test.ts "box 5: invoices-concurrency.db.test.ts (gapless under a race and a rollback)"
have packages/api/src/modules/billing/__tests__/invoice-pdf.test.ts "box 5: invoice-pdf.test.ts (en and am)"
for f in invoice-en.pdf invoice-am.pdf; do
  [[ -s docs/nov_30/stage_4_gate/$f ]] && head -c5 "docs/nov_30/stage_4_gate/$f" | grep -q '%PDF-' \
    && pass "evidence docs/nov_30/stage_4_gate/$f is a PDF" || fail "evidence docs/nov_30/stage_4_gate/$f is missing or not a PDF"
done

# --- crons the boxes depend on (expiry, boosts, subscriptions) -----------------------------------------
for job in order-expiry boost-expiry subscription-cycle; do
  has apps/scheduler/src/schedule.ts "job\('$job'\)" "scheduler runs $job"
done

# --- finance console and member screens (S4.4 to S4.7) -------------------------------------------------
for d in payments orders invoices revenue catalog plans bank-accounts; do
  have "apps/portal/src/app/[locale]/admin/$d" "admin/$d exists"
done
have apps/api/src/jobs/render-invoice.ts "invoice.render job exists"
have apps/api/src/jobs/review-listing.ts "listing.review job exists"

# --- box 6: nothing in the tree turns billing on --------------------------------------------------------
has packages/database/prisma/schema.prisma 'billing_enforce +Boolean @default\(false\)' "billing_enforce defaults to false in the schema"
if grep -qiE "billing_enforce[^;]*(=|SET)[^;]*true" <<<"$(cat "$MIG"/*/migration.sql | grep -v '^--')"; then
  fail "a migration sets billing_enforce to true"
else
  pass "no migration sets billing_enforce to true"
fi
if grep -qiE "INSERT INTO (public\.)?feature_flags[^;]*(true|'t')" <<<"$ALLSQL"; then
  fail "a migration seeds a feature flag as enabled"
else
  pass "no migration seeds a feature flag as enabled"
fi
for k in v2_billing v2_boosts v2_subscriptions; do
  has packages/core-sdk/src/feature-flags/index.ts "'$k'" "flag $k is declared"
done

# --- docs ---------------------------------------------------------------------------------------------------------
[[ -s docs/nov_30/stage_4_status.md ]] && pass "docs/nov_30/stage_4_status.md exists" || fail "docs/nov_30/stage_4_status.md is missing"
[[ -s docs/ops/payments.md ]] && pass "docs/ops/payments.md (Finance runbook) exists" || fail "docs/ops/payments.md is missing"

info "NOT checkable from this checkout (a deployed environment):"
info "  - the same flows on a hosted staging stack: no staging exists (S0.5 documented it, never provisioned it)"
info "  - receipt upload and the invoice PDF through a real R2 bucket and a presigned URL"
info "  - the Finance console and the Boost dialog clicked in a browser; the mobile screens on a device"
info "  - production: v2_billing / v2_boosts / v2_subscriptions off and billing_enforce false on the deployed config"

summary
