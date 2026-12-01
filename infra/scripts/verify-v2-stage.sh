#!/usr/bin/env bash
#
# v2 stage gate (S0.5).
#
#   infra/scripts/verify-v2-stage.sh <N> [--hooks-only] [--skip-mobile]
#
# Exit 0 means: the standard verification passed AND stage N's own checks passed.
# Non-zero means read the report. Every step runs even after a failure, so one
# run shows the whole picture; the summary at the end lists what failed.
#
#   A. Standard verification (docs/nov_30/implementation_plan/README.md)
#        type-check, lint, test
#        generated artefacts are fresh (pnpm generate:api changes nothing)
#        marketplace-app: tsc, eslint, jest
#   B. Database-backed suites. `pnpm test` runs without DATABASE_URL (turbo strips
#      it), so every *.db.test.ts skips itself and tests that never ran look like a
#      pass. This section starts a throwaway postgres:17 container (what CI's service
#      container is), builds a database the way CI does (roles.sql + prisma migrate
#      deploy), runs the db suites with zero skips allowed, boots apps/api under plain
#      tsx and probes it, then removes the container.
#   C. Stage hook: infra/scripts/v2-gates/stage-<N>.sh. Each stage fills its own
#      in as it ships (new matrix keys, guard triggers, flag state, ...). It is run
#      as a subprocess with STAGE and REPO exported; its exit code is its verdict.
#      A missing hook is a FAIL, not a skip. Helpers: v2-gates/lib.sh.
#
# Flags
#   --hooks-only    run section C only (fast loop while writing a stage hook)
#   --skip-mobile   skip the marketplace-app checks (printed as SKIP, never silent)
#
# Environment
#   V2_GATE_DB=auto|require|off   section B. auto (default): run it if Postgres is
#                                 reachable, WARN if not. require: unreachable is a
#                                 FAIL (use this for a real stage exit). off: skip.
#   V2_GATE_PG_URL                superuser URL of an existing, EMPTY-of-ours local cluster to
#                                 create the scratch database on, instead of starting a
#                                 container. It must be a clean cluster like CI's: the
#                                 migrations hand ownership to `gezalink_owner` when that
#                                 role exists, so the provisioned self-host cluster (55433)
#                                 gives different owners than CI and fails. Default: a
#                                 throwaway postgres:17 container (needs docker).
#   V2_GATE_API_PORT              default 4398
#   REDIS_URL                     default redis://localhost:56379
#   V2_GATE_ALLOW_REMOTE_DB=1     permit a non-local database host. Never point this at
#                                 production: the suites write (inside rolled-back
#                                 transactions, but still).
#
# This script never reads the root .env and never runs the Prisma CLI.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
# shellcheck source=v2-gates/lib.sh
. "$HERE/v2-gates/lib.sh"

usage() {
  echo "usage: infra/scripts/verify-v2-stage.sh <N: 0-7> [--hooks-only] [--skip-mobile]" >&2
  exit 2
}

STAGE=""
HOOKS_ONLY=0
SKIP_MOBILE=0
for arg in "$@"; do
  case "$arg" in
    --hooks-only)  HOOKS_ONLY=1 ;;
    --skip-mobile) SKIP_MOBILE=1 ;;
    -h|--help)     usage ;;
    -*)            echo "error: unknown flag $arg" >&2; usage ;;
    *)             [[ -z "$STAGE" ]] && STAGE="$arg" || { echo "error: more than one stage given" >&2; usage; } ;;
  esac
done

[[ "$STAGE" =~ ^[0-7]$ ]] || { echo "error: stage must be a number 0-7, got '${STAGE:-}'" >&2; usage; }

STAGE_FILE="$(ls "$REPO"/docs/nov_30/implementation_plan/stage-"$STAGE"-*.md 2>/dev/null | head -1)"
[[ -n "$STAGE_FILE" ]] || { echo "error: no docs/nov_30/implementation_plan/stage-$STAGE-*.md" >&2; exit 2; }

SUPER_URL=""
REDIS="${REDIS_URL:-redis://localhost:56379}"
DB_MODE="${V2_GATE_DB:-auto}"
export STAGE REPO

cd "$REPO"

# run_logged <label> <logfile> <cmd...>: run, pass/fail on exit code, tail on failure.
run_logged() {
  local label="$1" log="$2"; shift 2
  if "$@" >"$log" 2>&1; then
    pass "$label"
  else
    fail "$label"
    tail -30 "$log" | sed 's/^/        /'
  fi
}

LOGDIR="$(mktemp -d)"
trap 'rm -rf "$LOGDIR"' EXIT

printf '\n\033[1mv2 stage %s gate\033[0m  (%s)\n' "$STAGE" "$(basename "$STAGE_FILE")"

if [[ "$HOOKS_ONLY" -eq 0 ]]; then
# ===========================================================================
printf '\n\033[1mA. Standard verification\033[0m\n'
# ===========================================================================

run_logged "pnpm type-check" "$LOGDIR/tc.log" pnpm type-check
run_logged "pnpm lint"       "$LOGDIR/lint.log" pnpm lint
run_logged "pnpm test"       "$LOGDIR/test.log" pnpm test

# Generated artefacts. `git diff --exit-code` alone cannot tell "stale" from "I have
# not committed yet", so compare the paths before and after regenerating instead.
GEN_PATHS=(packages/api-client apps/api)
gen_snapshot() {
  git status --porcelain -- "${GEN_PATHS[@]}"
  git diff -- "${GEN_PATHS[@]}" | sha256sum
}
before="$(gen_snapshot)"
if pnpm generate:api >"$LOGDIR/gen.log" 2>&1; then
  after="$(gen_snapshot)"
  if [[ "$before" == "$after" ]]; then
    pass "pnpm generate:api changes nothing"
    if [[ -n "$(git status --porcelain -- "${GEN_PATHS[@]}")" ]]; then
      warn "packages/api-client or apps/api has uncommitted changes (fresh, but not committed)"
    fi
  else
    fail "generated artefacts are stale: pnpm generate:api changed them"
    git diff --stat -- "${GEN_PATHS[@]}" | sed 's/^/        /'
  fi
else
  fail "pnpm generate:api failed"
  tail -30 "$LOGDIR/gen.log" | sed 's/^/        /'
fi

if [[ "$SKIP_MOBILE" -eq 1 ]]; then
  skip "marketplace-app checks (--skip-mobile)"
elif [[ ! -d marketplace-app/node_modules ]]; then
  fail "marketplace-app/node_modules is missing: cd marketplace-app && npm install"
else
  ( cd marketplace-app && npx tsc --noEmit ) >"$LOGDIR/mp-tsc.log" 2>&1 \
    && pass "marketplace-app tsc" || { fail "marketplace-app tsc"; tail -30 "$LOGDIR/mp-tsc.log" | sed 's/^/        /'; }
  ( cd marketplace-app && npx eslint . ) >"$LOGDIR/mp-eslint.log" 2>&1 \
    && pass "marketplace-app eslint" || { fail "marketplace-app eslint"; tail -30 "$LOGDIR/mp-eslint.log" | sed 's/^/        /'; }
  ( cd marketplace-app && npm test ) >"$LOGDIR/mp-jest.log" 2>&1 \
    && pass "marketplace-app jest" || { fail "marketplace-app jest"; tail -30 "$LOGDIR/mp-jest.log" | sed 's/^/        /'; }
fi

# ===========================================================================
printf '\n\033[1mB. Database-backed suites\033[0m\n'
# ===========================================================================

db_host() { printf '%s' "$1" | sed -E 's#^[a-z]+://([^@/]*@)?([^:/?]+).*#\2#'; }
# Same server and credentials, another database name.
db_with_name() { printf '%s' "$1" | sed -E "s#/[^/?]*(\?.*)?\$#/$2#"; }

SCRATCH_DB=""
SCRATCH_ADMIN_URL=""
drop_scratch_db() {
  [[ -n "$SCRATCH_DB" ]] || return 0
  psql "$SCRATCH_ADMIN_URL" -X -q --no-psqlrc -c "DROP DATABASE IF EXISTS \"$SCRATCH_DB\" WITH (FORCE)" >/dev/null 2>&1
  SCRATCH_DB=""
}
API_PID=""
stop_api() { [[ -n "$API_PID" ]] && kill "$API_PID" 2>/dev/null; API_PID=""; }
PG_CONTAINER=""
stop_pg() { [[ -n "$PG_CONTAINER" ]] && docker rm -f "$PG_CONTAINER" >/dev/null 2>&1; PG_CONTAINER=""; }
trap 'stop_api; drop_scratch_db; stop_pg; rm -rf "$LOGDIR"' EXIT

# Sets SUPER_URL to a fresh local postgres:17 superuser URL. Ephemeral: no volume, bound
# to 127.0.0.1 on a free port, removed on exit.
start_pg() {
  command -v docker >/dev/null 2>&1 || { db_unavailable "docker is not installed (or set V2_GATE_PG_URL)"; return 1; }
  PG_CONTAINER="gezalink-v2gate-pg-$$"
  if ! docker run -d --rm --name "$PG_CONTAINER" -e POSTGRES_PASSWORD=postgres \
       -p 127.0.0.1::5432 postgres:17 >"$LOGDIR/docker.log" 2>&1; then
    PG_CONTAINER=""; db_unavailable "docker run postgres:17 failed: $(tail -1 "$LOGDIR/docker.log")"; return 1
  fi
  local port; port="$(docker port "$PG_CONTAINER" 5432/tcp | head -1 | sed 's/.*://')"
  SUPER_URL="postgres://postgres:postgres@127.0.0.1:$port/postgres"
  # pg_isready passes against the bootstrap server before initdb finishes; a real query does not.
  for _ in $(seq 1 60); do
    psql "$SUPER_URL" -X -A -t -q --no-psqlrc -c 'select 1' >/dev/null 2>&1 && return 0
    sleep 1
  done
  db_unavailable "the postgres:17 container did not accept connections in 60 s"; return 1
}

db_section() {
  case "$DB_MODE" in
    off) skip "database-backed suites (V2_GATE_DB=off)"; return ;;
    auto|require) ;;
    *) fail "V2_GATE_DB must be auto, require or off, got '$DB_MODE'"; return ;;
  esac

  command -v psql >/dev/null 2>&1 || { db_unavailable "psql is not installed"; return; }

  if [[ -n "${V2_GATE_PG_URL:-}" ]]; then
    SUPER_URL="$V2_GATE_PG_URL"
    local host; host="$(db_host "$SUPER_URL")"
    case "$host" in
      localhost|127.0.0.1|::1|'[::1]') ;;
      *)
        if [[ "${V2_GATE_ALLOW_REMOTE_DB:-}" != 1 ]]; then
          fail "refusing non-local database host '$host' (set V2_GATE_ALLOW_REMOTE_DB=1 to override; never production)"
          return
        fi ;;
    esac
  else
    start_pg || return
  fi
  SCRATCH_ADMIN_URL="$(db_with_name "$SUPER_URL" postgres)"
  if ! psql "$SCRATCH_ADMIN_URL" -X -A -t -q --no-psqlrc -c 'select 1' >/dev/null 2>&1; then
    db_unavailable "cannot reach ${SCRATCH_ADMIN_URL%%\?*}"
    return
  fi

  # A scratch database, built the way CI builds one (portal-ci / api-ci): roles.sql,
  # then `prisma migrate deploy` of the migrations in this checkout. The long-lived
  # local databases (55432, 55433) are not used: they are refreshed by hand, drift
  # behind the migrations (stage_0_status.md S0.5), and a suite that passes there
  # proves nothing about the tree under test.
  SCRATCH_DB="gezalink_v2gate_$$"
  if ! psql "$SCRATCH_ADMIN_URL" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$SCRATCH_DB\"" >/dev/null 2>&1; then
    SCRATCH_DB=""; fail "could not create a scratch database on ${SCRATCH_ADMIN_URL%%\?*}"; return
  fi
  local scratch_url; scratch_url="$(db_with_name "$SUPER_URL" "$SCRATCH_DB")"
  scratch_url="${scratch_url%%\?*}"
  info "db: ${scratch_url} (scratch)"

  if ! psql "$scratch_url" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -f infra/postgres/ci/roles.sql >/dev/null 2>"$LOGDIR/roles.log"; then
    fail "infra/postgres/ci/roles.sql"; tail -10 "$LOGDIR/roles.log" | sed 's/^/        /'; return
  fi
  # DIRECT_URL inline, so prisma.config.ts's load of the root .env (production) cannot
  # win: dotenv never overrides a variable that is already set. The banner is checked
  # anyway, because a migration run against the wrong database is not recoverable.
  if ( cd packages/database && DIRECT_URL="$scratch_url" pnpm exec prisma migrate deploy ) >"$LOGDIR/migrate.log" 2>&1 \
     && grep -q "\"$SCRATCH_DB\"" "$LOGDIR/migrate.log"; then
    pass "prisma migrate deploy on the scratch database ($(grep -oE '[0-9]+ migrations found' "$LOGDIR/migrate.log"))"
  else
    fail "prisma migrate deploy on the scratch database"; tail -20 "$LOGDIR/migrate.log" | sed 's/^/        /'; return
  fi
  if ( cd packages/database && DIRECT_URL="$scratch_url" pnpm exec prisma migrate status ) >"$LOGDIR/status.log" 2>&1; then
    pass "prisma migrate status is clean"
  else
    fail "prisma migrate status"; tail -20 "$LOGDIR/status.log" | sed 's/^/        /'
  fi

  # Superuser for both, as in CI: assertTransitionGuarded does SET LOCAL ROLE postgres,
  # and cron-workflow.test.ts clones the database.
  export DATABASE_URL="$scratch_url"
  export DIRECT_URL="$scratch_url"
  export SELFHOST_SUPERUSER_URL="$scratch_url"
  export REDIS_URL="$REDIS"
  export BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-v2-gate-secret-at-least-32-characters}"
  export CRON_SECRET="${CRON_SECRET:-v2-gate-cron-secret}"
  export PORTAL_ORIGIN="${PORTAL_ORIGIN:-http://localhost:3000}"

  run_logged "@Gezalink/api-server suite" "$LOGDIR/api-server.log" pnpm --filter @Gezalink/api-server test
  no_skips "@Gezalink/api-server" "$LOGDIR/api-server.log"

  # Other packages/api tests skip legitimately, so run only the db suites and require
  # that none skipped and some ran.
  run_logged "@Gezalink/api database suites" "$LOGDIR/api-db.log" \
    pnpm --filter @Gezalink/api exec vitest run .db.test.ts
  no_skips "@Gezalink/api database suites" "$LOGDIR/api-db.log"
  local ran; ran="$(grep -E '^\s*Tests ' "$LOGDIR/api-db.log" | grep -oE '[0-9]+ passed' | grep -oE '[0-9]+' | head -1)"
  if [[ "${ran:-0}" -gt 0 ]]; then pass "@Gezalink/api database tests ran: $ran"
  else fail "@Gezalink/api database tests did not run"; fi

  boot_smoke "$scratch_url"
}

# A suite using app.inject() proves routing, not that the process starts: vitest and
# plain node resolve modules differently (an `export *` that vitest follows is invisible
# to node's static named imports), and the react-server condition has to be passed by
# hand. This is the check that catches both. (The deleted verify-phase3.sh had the same check, section D.)
boot_smoke() {
  local port="${V2_GATE_API_PORT:-4398}" up=0
  ( cd apps/api && PORT="$port" HOST=127.0.0.1 LOG_LEVEL=warn BETTER_AUTH_URL="http://127.0.0.1:$port" \
      exec pnpm exec tsx --conditions=react-server src/index.ts ) >"$LOGDIR/boot.log" 2>&1 &
  API_PID=$!
  for _ in $(seq 1 40); do
    curl -fsS -m 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1 && { up=1; break; }
    kill -0 "$API_PID" 2>/dev/null || break
    sleep 1
  done
  if [[ "$up" -ne 1 ]]; then
    fail "apps/api does not boot under tsx --conditions=react-server"
    tail -15 "$LOGDIR/boot.log" | sed 's/^/        /'
    stop_api; return
  fi
  pass "apps/api boots and answers /health on :$port"
  local code
  for path in /v1/config /v1/locations/cities; do
    code="$(curl -s -o "$LOGDIR/probe.body" -w '%{http_code}' -m 10 "http://127.0.0.1:$port$path")"
    if [[ "$code" == 200 ]]; then pass "GET $path is 200"
    else
      fail "GET $path is $code, expected 200"
      info "body: $(head -c 400 "$LOGDIR/probe.body")"
      # pino writes asynchronously: without this pause the error line is often not in the file yet,
      # which is how a 500 here once looked like it had logged nothing.
      sleep 2
      grep -E '"level":(50|60)' "$LOGDIR/boot.log" | tail -3 | cut -c1-1500 | sed 's/^/        /'
      # LOGDIR is removed on exit; keep the boot log of a failed probe.
      kept="${TMPDIR:-/tmp}/v2-gate-boot-fail-$$.log"; cp "$LOGDIR/boot.log" "$kept" 2>/dev/null && info "boot log kept: $kept"
    fi
  done
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 10 -X POST "http://127.0.0.1:$port/internal/cron/listing-lifecycle")"
  if [[ "$code" == 401 ]]; then pass "POST /internal/cron/* without the secret is 401"; else fail "cron route without a secret is $code, expected 401"; fi
  stop_api
}

db_unavailable() {
  if [[ "$DB_MODE" == require ]]; then fail "database-backed suites: $1"
  else warn "database-backed suites NOT run: $1 (V2_GATE_DB=require makes this a failure)"; fi
}

no_skips() {
  local label="$1" log="$2" n
  n="$(grep -oE '[0-9]+ skipped' "$log" | head -1 | grep -oE '[0-9]+' || true)"
  if [[ "${n:-0}" -eq 0 ]]; then pass "$label: no test skipped for want of a database"
  else fail "$label: $n test(s) skipped"; fi
}

db_section
fi  # HOOKS_ONLY

# ===========================================================================
printf '\n\033[1mC. Stage %s checks\033[0m\n' "$STAGE"
# ===========================================================================

HOOK="$HERE/v2-gates/stage-$STAGE.sh"
if [[ ! -f "$HOOK" ]]; then
  fail "missing hook infra/scripts/v2-gates/stage-$STAGE.sh"
else
  hook_out="$(bash "$HOOK" 2>&1)"; hook_rc=$?
  [[ -n "$hook_out" ]] && printf '%s\n' "$hook_out"
  if [[ "$hook_rc" -eq 0 ]]; then
    pass "stage-$STAGE.sh exited 0"
    [[ -z "$hook_out" ]] && info "(the hook printed nothing: it is still a placeholder)"
  else
    fail "stage-$STAGE.sh exited $hook_rc"
  fi
fi

# ===========================================================================
summary
