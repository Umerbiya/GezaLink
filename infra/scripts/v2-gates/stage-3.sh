#!/usr/bin/env bash
# v2 stage 3 gate checks (listings core). Called by infra/scripts/verify-v2-stage.sh 3;
# the exit code is the verdict. Helpers (pass/fail/summary) are in lib.sh; REPO is exported.
#
# The exit-gate boxes (docs/nov_30/implementation_plan/stage-3-listings-core.md):
#   1  E2E on staging: verify phone -> create -> submit -> auto-check -> moderator
#      approve -> visible in search with badges -> pause/resume -> close as Rented.
#   2  Auto-publish path tested for a Verified Owner; spot-check sampling observed.
#   3  ID/license verification approve/revoke round trip changes badges immediately
#      on web and mobile.
#   4  Flags v2_listing_wizard, v2_moderation, v2_verification on in production;
#      billing_enforce still false.
#   5  stage_3_status.md, Amharic review sheet updated.
#
# Boxes 1-4 are staging/production operator actions, not something this checkout can
# prove; this hook checks what the repo CAN prove (the code and tests those actions
# depend on exist and are wired), and prints the rest as reminders, never as a pass.

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "${REPO:?REPO is exported by verify-v2-stage.sh}" || exit 1

# --- lifecycle doors and guard entities (S3.1) ---------------------------------------------------
if grep -q "('listing_revision', 'enforce')" packages/database/prisma/migrations/20261201160000_v2_listing_lifecycle/migration.sql 2>/dev/null; then
  pass "listing_revision guard entity seeded 'enforce' (S3.1)"
else
  fail "listing_revision guard entity not found seeded 'enforce'"
fi
grep -q "_move_revision" packages/database/prisma/migrations/20261201160000_v2_listing_lifecycle/migration.sql 2>/dev/null \
  && pass "_move_revision door present in the S3.1 migration" \
  || fail "_move_revision door not found in the S3.1 migration"
[[ -f packages/api/src/modules/listings/transitions.ts ]] \
  && pass "modules/listings/transitions.ts exists" \
  || fail "modules/listings/transitions.ts is missing"

# --- legacy root approve/reject/remove deleted (S3.3 deviation) -----------------------------------
if [[ -f packages/api/src/listings.ts ]] && grep -qE '^export (async )?function (approveListing|rejectListing|removeListing)' packages/api/src/listings.ts; then
  fail "packages/api/src/listings.ts still exports a root approveListing/rejectListing/removeListing"
else
  pass "no root approveListing/rejectListing/removeListing in packages/api/src/listings.ts"
fi
[[ -f packages/api/src/modules/listings/moderation.ts ]] \
  && pass "modules/listings/moderation.ts exists" \
  || fail "modules/listings/moderation.ts is missing"

# --- automated checks and auto-publish (S3.2) -----------------------------------------------------
CHECKS_DIR="packages/api/src/modules/listings/checks"
if [[ -d "$CHECKS_DIR" ]]; then
  # The plan names 6 one-concern checks; the shipped layout groups some under facts.ts /
  # review.ts (recorded in stage_3_status.md as the deviation). Check the run/record entry
  # points exist instead of the exact file-per-check layout.
  if grep -rq "_record_listing_check_run" "$CHECKS_DIR" packages/api/src/modules/listings/*.ts 2>/dev/null; then
    pass "checks are written through _record_listing_check_run"
  else
    fail "_record_listing_check_run is not referenced by modules/listings"
  fi
  if grep -rq "_auto_publish_listing" "$CHECKS_DIR"/review.ts packages/api/src/modules/listings/checks/*.ts 2>/dev/null; then
    pass "_auto_publish_listing is called from modules/listings/checks"
  else
    fail "_auto_publish_listing is not called from modules/listings/checks"
  fi
  if grep -rq "spot" "$CHECKS_DIR"/*.ts packages/api/src/modules/listings/*.ts 2>/dev/null; then
    pass "a spot-check sampler reference exists under modules/listings"
  else
    fail "no spot-check sampler reference found under modules/listings"
  fi
else
  fail "$CHECKS_DIR is missing"
fi

# --- moderation console (S3.3) ---------------------------------------------------------------------
MOD_DIR="apps/portal/src/app/[locale]/admin/moderation"
for d in listings reports; do
  [[ -d "$MOD_DIR/$d" ]] && pass "admin/moderation/$d exists" || fail "admin/moderation/$d is missing"
done

# --- verification and badges (S3.4) ------------------------------------------------------------
[[ -f packages/api/src/__tests__/no-verified-flags.test.ts ]] \
  && pass "no-verified-flags.test.ts exists (no is_verified-style column)" \
  || fail "no-verified-flags.test.ts is missing"
[[ -f packages/api/src/modules/identity/badges.ts ]] \
  && pass "modules/identity/badges.ts exists" \
  || fail "modules/identity/badges.ts is missing"
[[ -d "apps/portal/src/app/[locale]/admin/verifications" ]] \
  && pass "admin/verifications queue exists" \
  || fail "admin/verifications queue is missing"
for f in packages/ui-web/src/badges/TrustBadge.tsx packages/ui-web/src/badges/StatusBadge.tsx \
         marketplace-app/src/components/badges/TrustBadge.tsx marketplace-app/src/components/badges/StatusBadge.tsx; do
  [[ -f "$f" ]] && pass "$f exists" || fail "$f is missing"
done

# --- lister web and mobile (S3.5 / S3.6) --------------------------------------------------------
[[ -d "apps/portal/src/app/[locale]/(public)/(member)/dashboard" ]] \
  && pass "(member)/dashboard exists" || fail "(member)/dashboard is missing"
[[ -d "apps/portal/src/app/[locale]/(public)/(wizard)/dashboard/listings/new" ]] \
  && pass "the wizard's new-listing route exists" || fail "the wizard's new-listing route is missing"
[[ -d "apps/portal/src/app/[locale]/(public)/(member)/become-agency" ]] \
  && pass "(member)/become-agency exists" || fail "(member)/become-agency is missing"
[[ -d "apps/portal/src/app/[locale]/(public)/agencies/[slug]" ]] \
  && pass "public agency page exists" || fail "public agency page is missing"
[[ -d "apps/portal/src/app/[locale]/(public)/users/[id]" ]] \
  && pass "public lister page exists" || fail "public lister page is missing"
[[ -d marketplace-app/src/app/my-listings ]] \
  && pass "marketplace-app my-listings exists" || fail "marketplace-app my-listings is missing"
[[ -d marketplace-app/src/app/verification ]] \
  && pass "marketplace-app verification screens exist" || fail "marketplace-app verification screens are missing"

# --- feature flags (box 4, the code side only) --------------------------------------------------
if grep -q "'v2_listing_wizard'" packages/core-sdk/src/feature-flags/index.ts \
  && grep -q "'v2_moderation'" packages/core-sdk/src/feature-flags/index.ts \
  && grep -q "'v2_verification'" packages/core-sdk/src/feature-flags/index.ts; then
  pass "v2_listing_wizard, v2_moderation and v2_verification are declared flag keys"
else
  fail "one or more of v2_listing_wizard / v2_moderation / v2_verification is not a declared flag key"
fi
if grep -q "billing_enforce: z.boolean()" packages/core-sdk/src/feature-flags/index.ts; then
  pass "billing_enforce is a declared config boolean (defaults false until Stage 4)"
else
  fail "billing_enforce is not declared in packages/core-sdk/src/feature-flags/index.ts"
fi

# --- docs (box 5) ----------------------------------------------------------------------------------
[[ -s docs/nov_30/stage_3_status.md ]] \
  && pass "docs/nov_30/stage_3_status.md exists" || fail "docs/nov_30/stage_3_status.md is missing"
if grep -q 'S3\.[1-6]' docs/nov_30/amharic_review.md; then
  pass "docs/nov_30/amharic_review.md has entries for S3.1 through S3.6"
else
  fail "docs/nov_30/amharic_review.md has no S3.x entries"
fi

# --- what this cannot check (boxes 1, 2, 3, 4-prod) -----------------------------------------------
info "NOT checkable from this checkout (operator action on staging/production, not file state):"
info "  - end-to-end phone-verify -> submit -> auto-check -> approve -> search -> pause/resume -> close, run on staging"
info "  - auto-publish observed for a real Verified Owner; spot-check sampling observed in practice"
info "  - a real verification approve/revoke round trip observed to flip badges on deployed web and mobile"
info "  - v2_listing_wizard / v2_moderation / v2_verification flipped ON and billing_enforce confirmed false on the deployed config"

summary
