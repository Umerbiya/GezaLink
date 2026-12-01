#!/usr/bin/env bash
# v2 stage 1 gate checks (decommission). Called by infra/scripts/verify-v2-stage.sh 1;
# the exit code is the verdict. Helpers (pass/fail/summary) are in lib.sh; REPO is exported.
#
# The exit-gate boxes (docs/nov_30/implementation_plan/stage-1-decommission.md):
#   1  partner-app gone, no partner CI job
#   2  admin console has only the kept routes (the per-role 404 behaviour is route-rules.test.ts,
#      which the runner's `pnpm test` already ran; this checks the page tree on disk)
#   3  green type-check / lint / tests: the runner's section A
#   4  removed crons absent from the scheduler and from apps/api
#   5  marketplace-app has none of the removed entry points, at the version that removes them
#   6  stage_1_status.md written, CLAUDE.md role section current
#
# What this cannot check: that MOBILE_MIN_VERSION_MARKETPLACE is set on the DEPLOYED api. That is an
# environment value, not a file; it is printed as a reminder, never as a pass.

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "${REPO:?REPO is exported by verify-v2-stage.sh}" || exit 1

REMOVED_CRONS=(advisor-backfill fomo-closeout inquiry-expiry lease-renewal requirement-expiry reserve-expiry)
MIN_APP_VERSION="1.2.0"

# Lines of a file that are not comments (the retired lock-id comment in apps/api names the old jobs).
code_lines() { grep -vE '^\s*(//|\*|/\*)' "$1"; }

# --- 1. partner-app ------------------------------------------------------------------------------
[[ ! -e partner-app ]] && pass "partner-app/ does not exist" || fail "partner-app/ still exists"
[[ -z "$(git ls-files partner-app)" ]] && pass "no tracked file under partner-app/" || fail "tracked files under partner-app/"
[[ ! -e .github/workflows/partner-ci.yml ]] && pass "no partner-ci.yml" || fail ".github/workflows/partner-ci.yml exists"
if grep -rliE '^\s*partner[a-z_-]*:|working-directory:\s*partner-app|partner-app/' .github/workflows >/dev/null 2>&1; then
  fail "a workflow still has a partner job or path"
else
  pass "no workflow has a partner job or path"
fi

# --- 2. admin route tree -------------------------------------------------------------------------
ADMIN_DIR="apps/portal/src/app/[locale]/admin"
removed_prefixes="$(sed -n '/REMOVED_ADMIN_PREFIXES/,/^\];/p' apps/portal/lib/route-rules.ts | grep -oE "'/admin/[a-z-]+'" | tr -d "'" | sed 's#^/admin/##')"
if [[ -z "$removed_prefixes" ]]; then
  fail "could not read REMOVED_ADMIN_PREFIXES from apps/portal/lib/route-rules.ts"
else
  leftover=""
  while read -r seg; do [[ -e "$ADMIN_DIR/$seg" ]] && leftover="$leftover $seg"; done <<<"$removed_prefixes"
  if [[ -z "$leftover" ]]; then pass "no admin directory exists for any of the $(wc -l <<<"$removed_prefixes") removed prefixes"
  else fail "admin directories for removed prefixes still exist:$leftover"; fi
fi
actual_top="$(find "$ADMIN_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | tr '\n' ' ')"
expected_top="audit geography listing-reports listings notifications settings system-config unauthorized users "
[[ "$actual_top" == "$expected_top" ]] && pass "admin top-level routes are exactly the kept set" \
  || fail "admin top-level routes differ. expected: $expected_top | actual: $actual_top"

# --- 4. crons ------------------------------------------------------------------------------------
cron_bad=0
for job in "${REMOVED_CRONS[@]}"; do
  if code_lines apps/scheduler/src/schedule.ts | grep -q "$job" \
     || code_lines apps/api/src/routes/internal/index.ts | grep -q "$job" \
     || [[ -e "packages/api/src/cron/$job.ts" ]]; then
    fail "removed cron '$job' is still scheduled, served or present"; cron_bad=1
  fi
done
[[ "$cron_bad" -eq 0 ]] && pass "none of the ${#REMOVED_CRONS[@]} removed crons is in the scheduler, apps/api or packages/api/src/cron"

# --- 5. marketplace-app --------------------------------------------------------------------------
APP=marketplace-app/src
gone=(
  "$APP/app/requests" "$APP/app/appointments" "$APP/app/discounts" "$APP/app/owner/offers.tsx"
  "$APP/services/find-me.ts" "$APP/components/find-me-sheet.tsx" "$APP/lib/requirement.ts"
  "$APP/services/api/requirements-repo.ts" "$APP/services/api/appointments-repo.ts"
  "$APP/providers/appointments-provider.tsx"
)
present=""
for p in "${gone[@]}"; do [[ -e "$p" ]] && present="$present $p"; done
for p in "$APP"/lib/appointment-*.ts; do [[ -e "$p" ]] && present="$present $p"; done
[[ -z "$present" ]] && pass "marketplace-app has none of the removed screens, services or libs" \
  || fail "marketplace-app still has:$present"

if grep -rnE "router\.(push|replace)\([^)]*['\"/](requests|appointments|discounts|owner/offers)" "$APP" --include=*.tsx --include=*.ts >/dev/null; then
  fail "marketplace-app still navigates to a removed route"
else
  pass "marketplace-app navigates to no removed route"
fi

app_version="$(node -p "require('./marketplace-app/app.json').expo?.version ?? require('./marketplace-app/app.json').version" 2>/dev/null)"
if [[ -n "$app_version" ]] && [[ "$(printf '%s\n%s\n' "$MIN_APP_VERSION" "$app_version" | sort -V | head -1)" == "$MIN_APP_VERSION" ]]; then
  pass "marketplace-app is $app_version (>= $MIN_APP_VERSION, the release that removes the screens)"
else
  fail "marketplace-app version is '${app_version:-unreadable}', need >= $MIN_APP_VERSION"
fi
[[ "$(node -p "require('./marketplace-app/package.json').version")" == "$app_version" ]] \
  && pass "marketplace-app package.json and app.json agree on the version" \
  || fail "marketplace-app package.json and app.json versions differ"
grep -q "1\.2\.0" apps/api/.env.example && pass "apps/api/.env.example documents the 1.2.0 floor" \
  || fail "apps/api/.env.example does not mention the 1.2.0 floor"
info "reminder (not checkable from the repo): set MOBILE_MIN_VERSION_MARKETPLACE=$MIN_APP_VERSION on the deployed apps/api once the build is live"

# --- 6. docs -------------------------------------------------------------------------------------
[[ -s docs/nov_30/stage_1_status.md ]] && pass "docs/nov_30/stage_1_status.md exists" || fail "docs/nov_30/stage_1_status.md is missing"
grep -q '^### Roles (v2' CLAUDE.md && pass "CLAUDE.md has the v2 roles section" || fail "CLAUDE.md has no '### Roles (v2' section"
if grep -nE 'admin/\*.*(subcity_admin|intake_agent|advisor)' CLAUDE.md >/dev/null; then
  fail "CLAUDE.md still lists v1 roles as the admin console's users"
else
  pass "CLAUDE.md does not list v1 roles for the admin console"
fi

summary
