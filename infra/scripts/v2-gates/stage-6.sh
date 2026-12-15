#!/usr/bin/env bash
# v2 stage 6 gate checks (admin console and product polish). Called by infra/scripts/verify-v2-stage.sh 6; the exit
# code is the verdict. Helpers (pass/fail/summary) are in lib.sh; STAGE and REPO are exported.
#
# The exit-gate boxes (docs/nov_30/implementation_plan/stage-6-admin-and-experience.md):
#   1  each staff role completes its runbook tasks without SQL.
#   2  en/am parity at 100%; the Amharic review sheet is signed off.
#   3  Lighthouse budgets pass; an accessibility check of the main flows is done.
#   4  the mobile and web parity checklist is complete.
#
# This checks what the tree can prove: the screens and doors behind box 1, the parity tests, the Lighthouse config,
# the runbooks. A person doing the tasks, a native speaker's sign-off and a measured Lighthouse run are not
# checkable here; they are printed, never passed (docs/dec_13/release_runbook.md Part C).

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "${REPO:?REPO is exported by verify-v2-stage.sh}" || exit 1

MIG=packages/database/prisma/migrations
have() { [[ -e "$1" ]] && pass "$2" || fail "$2 ($1 is missing)"; }
has()  { grep -qE "$2" "$1" 2>/dev/null && pass "$3" || fail "$3 (no match for $2 in $1)"; }

for m in v2_admin_console v2_users_staff v2_seo_closed_listings; do
  ls -d "$MIG"/*_"$m" >/dev/null 2>&1 && pass "migration *_$m exists" || fail "migration *_$m is missing"
done

ALLSQL="$(cat "$MIG"/*/migration.sql)"
for fn in _set_feature_flag _settings_save _set_profile_status _staff_assign _users_search _user_detail _dash_moderation _dash_payments; do
  grep -q "FUNCTION public.$fn" <<<"$ALLSQL" && pass "SQL door $fn is defined" || fail "SQL door $fn is not defined in any migration"
done

# box 1: every console screen a runbook sends a staff member to
A='apps/portal/src/app/[locale]/admin'
for d in moderation/listings moderation/reports verifications users staff flags settings audit payments orders invoices revenue catalog plans bank-accounts system/jobs; do
  have "$A/$d" "admin/$d exists"
done
for f in docs/ops/moderation.md docs/ops/payments.md docs/ops/admin-console.md; do
  [[ -s $f ]] && pass "runbook $f exists" || fail "runbook $f is missing"
done
have apps/portal/lib/sidebar-nav.test.ts "navigation is pinned role by role (sidebar-nav.test.ts)"
have packages/api/src/modules/admin/__tests__/console.db.test.ts "console.db.test.ts (dashboard shaped by role)"

# box 2: parity
have apps/portal/components/marketplace/__guards__/am-parity.test.ts "box 2: portal en/am parity test (am-parity.test.ts)"
has marketplace-app/src/i18n/messages.test.ts "Ethiopic|am" "box 2: the app's i18n test checks Amharic"
[[ -s docs/nov_30/amharic_review.md ]] && pass "the Amharic review sheet exists" || fail "docs/nov_30/amharic_review.md is missing"
# The sign-off block is a table; the reviewer row is empty (`| Reviewer (name, role) | |`) until someone signs.
if grep -E '^\| Reviewer \(name, role\) \|' docs/nov_30/amharic_review.md | grep -qE '\|[[:space:]]*[^|[:space:]][^|]*\|[[:space:]]*$'; then
  pass "box 2: the Amharic review sheet carries a sign-off"
else
  warn "box 2: the Amharic review sheet is not signed off (a native speaker has to; R6.5 owns it)"
fi

# box 3: Lighthouse config
have lighthouserc.cjs "box 3: lighthouserc.cjs exists"
has lighthouserc.cjs "assertMatrix" "box 3: Lighthouse asserts per page (assertMatrix)"

# box 4: parity checklist is in the status file
has docs/nov_30/stage_6_status.md "parity checklist" "box 4: stage_6_status.md carries the web <-> mobile parity checklist"
[[ -s docs/nov_30/stage_6_status.md ]] && pass "docs/nov_30/stage_6_status.md exists" || fail "docs/nov_30/stage_6_status.md is missing"

info "NOT checkable from this checkout (dec-13 release_runbook.md Part C):"
info "  - box 1: Admin, Moderator and Finance each doing their runbook tasks in a browser on staging, with no psql"
info "  - box 2: a native Amharic speaker's sign-off"
info "  - box 3: a measured Lighthouse run against staging and an accessibility pass on the main flows"
info "  - box 4: the open rows of the parity checklist, looked at on a device"

summary
