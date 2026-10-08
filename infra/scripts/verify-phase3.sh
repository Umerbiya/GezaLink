#!/usr/bin/env bash
#
# Phase 3 — the exit gate.
#
#   infra/scripts/verify-phase3.sh
#
# Exit 0 means the REST surface is complete, correctly scoped, and cannot leak one
# user's identity into another's request. Non-zero means read the report; do not
# start Phase 8's mobile swap on top of it.
#
# HOW THIS ONE DIFFERS FROM PHASES 1 AND 2
#
# Those gates are pure psql: they measure a database. Phase 3's deliverable is an
# *application*, so most of its exit criteria live in the test suite — the 200-way
# concurrency proof, the error contract read out of the mobile apps' own source, the
# 84-route registry parity against the live catalog. Re-implementing those in bash
# would be a second, weaker copy.
#
# So this script's job is to run them **with a database attached** and then check
# the handful of things a test cannot: that the service actually boots, that the
# generated artefacts are committed, and the four database-side properties the
# whole `auth` shim rests on.
#
# The distinction matters because of how `pnpm test` behaves. turbo strips env vars
# it is not told about, so without `DATABASE_URL` in turbo.json's test task the
# integration suites **skip themselves** — 19 tests that look like a pass. This
# script passes it explicitly and then asserts the skip count is zero, so the gate
# cannot be satisfied by tests that did not run.
#
# Sections:
#
#   A. Toolchain and the generated artefacts are current
#   B. The database-side legs of the auth shim (the four from plan §0)
#   C. The test suite, with a database — including zero skips
#   D. The service boots and answers correctly
#   E. Coverage: every RPC the mobile apps call has a route

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

SUPER_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"
APP_URL="${SELFHOST_APP_URL:-postgres://gezalink_app:devpassword@localhost:55433/gezalink?pgbouncer=true&connection_limit=1}"
REDIS="${REDIS_URL:-redis://localhost:56379}"
PORT="${PHASE3_PORT:-4399}"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
info() { printf '        %s\n' "$1"; }

local_major="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  run_q() { psql "$SUPER_URL" -X -A -t -q --no-psqlrc -f -; }
elif command -v docker >/dev/null 2>&1; then
  run_q() {
    docker run --rm -i --network=host -e PGURL="$SUPER_URL" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -A -t -q --no-psqlrc -f -'
  }
else
  echo "error: need psql >= 17 or docker." >&2; exit 1
fi

q() { printf '%s\n' "$1" | run_q 2>/dev/null; }

check_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then pass "$label: $actual"
  else fail "$label: got $actual, expected $expected"; fi
}

if ! q 'select 1' >/dev/null; then
  echo "error: cannot reach ${SUPER_URL%%\?*}" >&2
  echo "       docker compose -f infra/docker-compose.selfhost.yml up -d" >&2
  echo "       infra/scripts/provision-selfhost-db.sh" >&2
  exit 1
fi

printf '\n\033[1mPhase 3 gate — the Fastify REST API\033[0m\n'
printf '  db:    %s\n' "${SUPER_URL%%\?*}"
printf '  redis: %s\n' "$REDIS"

# ===========================================================================
printf '\n\033[1mA. Generated artefacts are current\033[0m\n'
# ===========================================================================
#
# §3.3's promise is "one declaration, three consumers". A generator nobody reruns
# produces a client that silently describes last week's API — and the client is
# what two production mobile apps will be built against in Phase 8.

cd "$REPO"

if pnpm --filter @Gezalink/api-server generate:signatures >/dev/null 2>&1 &&
   pnpm --filter @Gezalink/api-server generate:client >/dev/null 2>&1 &&
   pnpm --filter @Gezalink/api-server generate:openapi >/dev/null 2>&1; then
  pass "all three generators run"
else
  fail "a generator failed — run them individually to see why"
fi

generated=(
  apps/api/src/rpc/signatures.generated.ts
  apps/api/openapi.json
  packages/api-client/src/generated.ts
)
if git -C "$REPO" diff --quiet -- "${generated[@]}"; then
  pass "generated files match the committed copies"
else
  fail "generated files are stale — commit the regenerated output"
  git -C "$REPO" diff --stat -- "${generated[@]}" | sed 's/^/        /'
fi

check_eq "registry declares 87 routes" 87 \
  "$(grep -cE "^  [a-z0-9_]+: \{ (method|returns)" "$REPO/apps/api/src/rpc/signatures.generated.ts")"

# ===========================================================================
printf '\n\033[1mB. The four legs of the auth shim still hold\033[0m\n'
# ===========================================================================
#
# Plan §0: "Authorization rests on four legs, not one: the GUC, service_role's
# BYPASSRLS, the 107 functions keeping their owner, and the three mobile_* views
# staying non-security_invoker. Break any leg and the database returns EMPTY
# RESULTS rather than errors."
#
# Phase 3 is the first phase that *reads through* all four on every request, so the
# gate re-checks them rather than trusting Phase 1's word.

check_eq "auth.uid() exists and reads the claims GUC" 1 \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='auth' and p.proname='uid';")"

# `boolean || text` renders as true/false, not psql's t/f — the concatenation casts
# rather than formatting.
check_eq "gezalink_owner is BYPASSRLS and not a superuser" "true|false" \
  "$(q "select rolbypassrls||'|'||rolsuper from pg_roles where rolname='gezalink_owner';")"

check_eq "service_role is BYPASSRLS" t \
  "$(q "select rolbypassrls from pg_roles where rolname='service_role';")"

# The one that produces zero rows instead of an error. A view created with
# security_invoker=true runs with the CALLER's privileges, so `anon` reading
# mobile_listings would be checked against `listings` — which anon cannot read —
# and the marketplace feed would go empty for every signed-out visitor.
for v in mobile_listings mobile_listing_media mobile_sub_cities; do
  check_eq "$v is NOT security_invoker" "" \
    "$(q "select coalesce((select unnest(reloptions) from pg_class where relname='$v' and relnamespace='public'::regnamespace and unnest(reloptions) like 'security_invoker%'),'');" 2>/dev/null || echo "")"
done

check_eq "gezalink_app is NOINHERIT (no standing privileges)" f \
  "$(q "select rolinherit from pg_roles where rolname='gezalink_app';")"

# The other half of that, and the one Phase 3 discovered the hard way: NOINHERIT plus
# zero direct grants means a fresh connection can read NOTHING until it switches role.
# Asserted so the fix in packages/database/src/client.ts (`options: -c role=…`) cannot
# be removed without this gate noticing. See findings §2.
check_eq "gezalink_app has no direct table grants" 0 \
  "$(q "select count(*) from information_schema.role_table_grants where grantee='gezalink_app';")"
check_eq "gezalink_app cannot USAGE schema public unaided" f \
  "$(q "select has_schema_privilege('gezalink_app','public','USAGE');")"

# The grants the five direct reads depend on. The views must be readable by a
# guest; favorites and saved searches must NOT be.
check_eq "anon can SELECT the three mobile views" 3 \
  "$(q "select count(distinct table_name) from information_schema.role_table_grants where grantee='anon' and privilege_type='SELECT' and table_name in ('mobile_listings','mobile_listing_media','mobile_sub_cities');")"

check_eq "anon has NO grant on user_favorites or saved_searches" 0 \
  "$(q "select count(*) from information_schema.role_table_grants where grantee='anon' and table_name in ('user_favorites','saved_searches');")"

check_eq "the own-row policies exist on both" 2 \
  "$(q "select count(*) from pg_policies where schemaname='public' and tablename in ('user_favorites','saved_searches') and qual like '%auth.uid()%';")"

# job_outbox, which /internal/jobs/drain reads. service_role only.
check_eq "job_outbox is service_role-only" 0 \
  "$(q "select count(*) from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name='job_outbox';")"

# ===========================================================================
printf '\n\033[1mC. The test suite, with a database\033[0m\n'
# ===========================================================================
#
# This is where most of §3.7 actually lives: the 200-way concurrency proof, the
# error contract read out of the mobile apps' own source, and the registry parity
# check against the live catalog.

export DATABASE_URL="$APP_URL"
# cron-workflow.test.ts clones the database, which gezalink_app may not do.
export SELFHOST_SUPERUSER_URL="$SUPER_URL"
export REDIS_URL="$REDIS"
export BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-phase3-gate-secret-at-least-32-characters}"
export CRON_SECRET="${CRON_SECRET:-phase3-gate-cron-secret}"
export PORTAL_ORIGIN="${PORTAL_ORIGIN:-http://localhost:3000}"

test_log="$(mktemp)"
if pnpm --filter @Gezalink/api-server test >"$test_log" 2>&1; then
  pass "@Gezalink/api-server suite green"
else
  fail "@Gezalink/api-server suite red"
  tail -40 "$test_log" | sed 's/^/        /'
fi

# The point of running it from here rather than trusting `pnpm test`: turbo strips
# env vars it is not told about, so without DATABASE_URL the integration suites skip
# themselves and 19 tests that never ran look like a pass.
skipped="$(grep -oE '[0-9]+ skipped' "$test_log" | head -1 | grep -oE '[0-9]+' || echo 0)"
check_eq "no test skipped for want of a database" 0 "${skipped:-0}"

passed="$(grep -oE 'Tests +[0-9]+ passed' "$test_log" | grep -oE '[0-9]+' | head -1 || echo 0)"
info "api-server tests passed: ${passed:-0}"
rm -f "$test_log"

for pkg in @Gezalink/api-client @Gezalink/api @Gezalink/auth; do
  if pnpm --filter "$pkg" test >/dev/null 2>&1; then pass "$pkg suite green"
  else fail "$pkg suite red"; fi
done

# The workflow rewrite's database suites (packages/api/src/__tests__/*.db.test.ts,
# Stage 1 of docs/new/implementation_plan) skip themselves without a database, the
# same way the api-server ones do. @Gezalink/api has other, legitimately skipped
# tests, so instead of a package-wide zero-skip check, run just these and require
# that none skipped and some ran.
db_log="$(mktemp)"
if pnpm --filter @Gezalink/api exec vitest run .db.test.ts >"$db_log" 2>&1; then
  pass "@Gezalink/api database suites green"
else
  fail "@Gezalink/api database suites red"
  tail -40 "$db_log" | sed 's/^/        /'
fi
db_skipped="$(grep -oE '[0-9]+ skipped' "$db_log" | head -1 | grep -oE '[0-9]+' || echo 0)"
check_eq "no @Gezalink/api database test skipped" 0 "${db_skipped:-0}"
db_passed="$(grep -oE 'Tests +[0-9]+ passed' "$db_log" | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${db_passed:-0}" -gt 0 ]]; then pass "@Gezalink/api database tests ran: $db_passed"
else fail "@Gezalink/api database tests did not run"; fi
rm -f "$db_log"

# §3.7: "packages/api-client builds and type-checks under React Native's TS config".
# A separate config with no @types/node and React Native's resolution mode — the
# workspace default would hide a `process.env` or a Node-conditional import.
if pnpm --filter @Gezalink/api-client type-check:rn >/dev/null 2>&1; then
  pass "api-client type-checks under React Native's TS config"
else
  fail "api-client does not type-check under React Native's TS config"
fi

if pnpm type-check >/dev/null 2>&1; then pass "workspace type-check clean"
else fail "workspace type-check failed — run pnpm type-check"; fi

# ===========================================================================
printf '\n\033[1mD. The service boots and answers\033[0m\n'
# ===========================================================================
#
# A suite using `app.inject()` proves the routing; it does not prove the process
# starts, binds a port, or survives its own env validation. Those are the failures
# that only appear in a container.

export PORT="$PORT"
export LOG_LEVEL=warn
boot_log="$(mktemp)"
( cd "$REPO/apps/api" && exec npx tsx src/index.ts ) >"$boot_log" 2>&1 &
api_pid=$!
# shellcheck disable=SC2064
trap "kill $api_pid 2>/dev/null; rm -f '$boot_log'" EXIT

up=0
for _ in $(seq 1 30); do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then up=1; break; fi
  sleep 1
done

if [[ "$up" -eq 1 ]]; then
  pass "service listening on :$PORT"
else
  fail "service did not come up"
  tail -20 "$boot_log" | sed 's/^/        /'
fi

if [[ "$up" -eq 1 ]]; then
  http() { curl -s -o /dev/null -w '%{http_code}' -m 10 "$@"; }
  body() { curl -s -m 10 "$@"; }

  # A guest must reach the feed and reference data, or the marketplace is blank for
  # every signed-out visitor.
  check_eq "guest GET /v1/listings" 200 "$(http "http://127.0.0.1:$PORT/v1/listings?limit=1")"
  check_eq "guest GET /v1/geography/cities" 200 "$(http "http://127.0.0.1:$PORT/v1/geography/cities")"
  check_eq "guest GET /v1/geography/sub-cities" 200 "$(http "http://127.0.0.1:$PORT/v1/geography/sub-cities")"

  # And must NOT reach anything user-scoped.
  check_eq "guest GET /v1/offers is 401" 401 "$(http "http://127.0.0.1:$PORT/v1/offers")"
  check_eq "guest GET /v1/favorites is 401" 401 "$(http "http://127.0.0.1:$PORT/v1/favorites")"
  check_eq "guest GET /v1/broker/context is 401" 401 "$(http "http://127.0.0.1:$PORT/v1/broker/dashboard")"

  # The error contract, end to end: the bare RAISE code in both envelope fields.
  attempt="$(body -X POST -H 'content-type: application/json' -d '{"p_device_id":"phase3-gate"}' \
    "http://127.0.0.1:$PORT/v1/listings/00000000-0000-0000-0000-0000000000ff/inquiries")"
  check_eq "a RAISE code round-trips verbatim" \
    '{"data":null,"error":"listing_not_found","message":"listing_not_found"}' "$attempt"

  # /internal/* is fail-closed.
  check_eq "cron route refuses no secret" 401 \
    "$(http -X POST "http://127.0.0.1:$PORT/internal/cron/offer-expiry")"
  check_eq "cron route refuses a wrong secret" 401 \
    "$(http -X POST -H "x-cron-secret: wrong" "http://127.0.0.1:$PORT/internal/cron/offer-expiry")"
  check_eq "job drain refuses no secret" 401 \
    "$(http -X POST -H 'content-type: application/json' -d '{}' "http://127.0.0.1:$PORT/internal/jobs/drain")"
  check_eq "job drain accepts the secret" 200 \
    "$(http -X POST -H "x-cron-secret: $CRON_SECRET" -H 'content-type: application/json' -d '{"limit":1}' \
      "http://127.0.0.1:$PORT/internal/jobs/drain")"

  # An unregistered function must not be reachable by naming it.
  check_eq "an unregistered function is not routable" 404 \
    "$(http "http://127.0.0.1:$PORT/v1/approve_boost")"

  # Graceful shutdown — a deploy that kills mid-transaction can abort a
  # close_broker_deal between the payout row and its ledger entries.
  kill -TERM "$api_pid" 2>/dev/null
  drained=0
  for _ in $(seq 1 15); do
    if ! kill -0 "$api_pid" 2>/dev/null; then drained=1; break; fi
    sleep 1
  done
  if [[ "$drained" -eq 1 ]]; then pass "drains and exits on SIGTERM"
  else fail "did not exit on SIGTERM within 15s"; kill -9 "$api_pid" 2>/dev/null; fi
fi

# ===========================================================================
printf '\n\033[1mE. Coverage\033[0m\n'
# ===========================================================================
#
# Independent of the test suite, and counted from the mobile apps' source rather
# than from a list, because a hard-coded list is what made Appendix A say 51.

called="$(grep -rhoE "rpc(<[^>]*>)?\(\s*'[a-z0-9_]+'" \
  "$REPO/marketplace-app/src" "$REPO/partner-app/src" \
  --include='*.ts' --include='*.tsx' 2>/dev/null |
  grep -oE "'[a-z0-9_]+'" | tr -d "'" | sort -u | wc -l)"
info "distinct RPCs called from the two mobile apps: $called"

missing=0
while read -r fn; do
  [[ -z "$fn" ]] && continue
  grep -q "^  ${fn}: {" "$REPO/apps/api/src/rpc/signatures.generated.ts" || {
    fail "no route for $fn"; missing=$((missing + 1)); }
done < <(grep -rhoE "rpc(<[^>]*>)?\(\s*'[a-z0-9_]+'" \
  "$REPO/marketplace-app/src" "$REPO/partner-app/src" \
  --include='*.ts' --include='*.tsx' 2>/dev/null |
  grep -oE "'[a-z0-9_]+'" | tr -d "'" | sort -u)

[[ "$missing" -eq 0 ]] && pass "every RPC the mobile apps call has a REST route"

# The two Appendix A lists as portal-only: exposing "act on behalf of another user"
# on a surface two consumer apps can reach would be a privilege-escalation route.
for fn in submit_offer_on_behalf respond_offer_on_behalf; do
  if grep -q "^  ${fn}: {" "$REPO/apps/api/src/rpc/signatures.generated.ts"; then
    fail "$fn must NOT be on the mobile REST surface"
  else
    pass "$fn is correctly portal-only"
  fi
done

check_eq "exactly five routes are guest-callable" 5 \
  "$(grep -cE "auth: 'public'" "$REPO/packages/api-client/src/generated.ts")"

# ===========================================================================
printf '\n'
if [[ "$FAILED" -eq 0 ]]; then
  printf '\033[32m\033[1mPhase 3 gate: OPEN\033[0m\n\n'
  exit 0
fi
printf '\033[31m\033[1mPhase 3 gate: CLOSED\033[0m — fix the failures above before Phase 8.\n\n'
exit 1
