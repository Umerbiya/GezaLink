#!/usr/bin/env bash
#
# Phase 12 — the exit gate for §15.1, "Remove Supabase"
# (docs/api/migration-to-rest-api.md).
#
#   infra/scripts/verify-phase12.sh
#
# Static checks only. It does not touch the live Supabase project, R2 or any
# database. Run scripts/reconcile-media-to-r2.ts separately (dry run) to prove
# R2 parity before the Supabase project is deleted.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
cd "$REPO"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }

printf '\n\033[1mPhase 12 gate — Supabase removal\033[0m\n'

printf '\n\033[1mA. Deleted files stay deleted\033[0m\n'
for f in supabase packages/api/src/supabase-admin.ts packages/api/src/storage/mirror.ts \
         packages/api/src/cron/mirror-to-r2.ts apps/portal/src/app/api/cron/mirror-to-r2 \
         packages/database/prisma/seed-accounts.ts scripts/setup-storage-bucket.ts; do
  if [[ -e "$f" ]]; then fail "$f still exists"; else pass "$f is gone"; fi
done

printf '\n\033[1mB. No Supabase dependency\033[0m\n'
deps="$(grep -n '"@supabase/' packages/api/package.json apps/portal/package.json apps/api/package.json \
  apps/scheduler/package.json marketplace-app/package.json partner-app/package.json 2>/dev/null || true)"
if [[ -z "$deps" ]]; then pass "no @supabase/* in any package.json"; else fail "@supabase dependency remains:"; echo "$deps" | sed 's/^/        /'; fi
if grep -nE "^[^/*]*['\"]mirror-to-r2['\"]" apps/scheduler/src/schedule.ts apps/api/src/routes/internal/index.ts >/dev/null 2>&1; then
  fail "mirror-to-r2 is still scheduled or registered"
else
  pass "mirror-to-r2 is neither scheduled nor registered"
fi

printf '\n\033[1mC. The §15.1 grep gate (code only, comments excluded)\033[0m\n'
# Allowed: the legacy-session migration the mobile forced update still needs.
hits="$(grep -rniE "supabase" --include='*.ts' --include='*.tsx' \
    apps packages marketplace-app/src partner-app/src 2>/dev/null |
  grep -vE "node_modules|/\.next/|\.open-next|__tests__|\.test\.ts" |
  grep -vE "^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*|#)" |
  grep -vE "apps/api/src/routes/v1/auth-migrate\.ts|/lib/session-migration\.ts|(marketplace|partner)-app/src/providers/auth-provider\.tsx" |
  grep -vE "legal\.tsx|listings-provider\.tsx|listings-repo\.ts|listing/\[id\]\.tsx|errors\.test|api-client/src/index\.test" || true)"
if [[ -z "$hits" ]]; then
  pass "no code references to Supabase outside the allow-list"
else
  fail "Supabase still referenced in code:"; echo "$hits" | sed 's/^/        /'
fi

printf '\n\033[1mD. media-url has no Supabase branch\033[0m\n'
if grep -qi supabase packages/api/src/media-url.ts; then fail "media-url.ts mentions Supabase"; else pass "media-url.ts is Supabase-free"; fi
if grep -qiE "supabase" apps/portal/next.config.ts; then fail "next.config.ts mentions Supabase"; else pass "next.config.ts is Supabase-free"; fi

printf '\n\033[1mE. Not verified here\033[0m\n'
echo "        R2 parity (scripts/reconcile-media-to-r2.ts, dry run) and the Day-30 deletion of the"
echo "        Supabase project after a restorable copy of its final dump exists."

if [[ $FAILED -eq 0 ]]; then printf '\nPhase 12 gate PASSED.\n'; else printf '\nPhase 12 gate FAILED.\n'; exit 1; fi
