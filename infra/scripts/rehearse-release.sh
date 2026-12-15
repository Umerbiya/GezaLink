#!/usr/bin/env bash
#
# dec-13 R5.2 (AUD-001): rehearse the production migration window on STAGING, on an anonymized restore of the production dump.
#
#   REHEARSE_DIRECT_URL='postgres://postgres:<pw>@localhost:55434/gezalink'  \
#   REHEARSE_TARGET='localhost:55434/gezalink'                               \
#   [REHEARSE_DRAIN_EXEC='ssh <user>@<staging-host> docker compose -p gezalink-staging -f ... exec -T api'] \
#     infra/scripts/rehearse-release.sh [--out DIR] [--no-probe] [--skip-drain] [--role ROLE|none]
#
#   infra/scripts/rehearse-release.sh --checks-only        # READ ONLY structural checks; also the post-deploy go/no-go on production
#   infra/scripts/rehearse-release.sh --snapshot-only      # READ ONLY: row counts, id fingerprints and owners, no checks (the before/after pair on production)
#   infra/scripts/rehearse-release.sh --drain-only         # only step 5 (the outbox drain), on an already migrated staging database
#
# Run it from the repository checkout of the release candidate (the migrations that get applied are THIS checkout's
# packages/database/prisma/migrations), from a workstation with pnpm and psql and the staging tunnel
# (`ssh -N -L 55434:127.0.0.1:55434 <staging-host>`, release_runbook A.4), or on the staging host.
#
# What it does, in order (every step is timed, and everything goes to $OUT/rehearsal.log):
#   0  preflight       the target is staging (database marker, typed target), anonymized (content check, not a flag), Postgres 17,
#                      superuser, and no application is connected; the commit, the dirty state and the migration set.
#   1  before          `prisma migrate status`; the PENDING set (repo folders minus _prisma_migrations, by name, not "the newest");
#                      exact row counts of every table in public and archive_v1; id-set fingerprints of the core tables; owners.
#   2  migrate deploy  as gezalink_owner (so new objects keep production's owner; `?options=-c role=gezalink_owner`, proven locally),
#                      timed overall and per migration (_prisma_migrations started_at/finished_at), with slow statements and lock
#                      waits logged by the server (log_min_duration_statement, log_lock_waits, set on the database for the run), a
#                      sampler of every strong lock held on a public table, and a probe that every 0.25 s asks for the lock a writer
#                      needs on listings, listing_media, profiles and ba_session with a 100 ms timeout: "writes were blocked for N s".
#   3  after           counts again, the difference, the tables that must not change, id-set fingerprints, owners of every new object.
#   4  checks          the structural go/no-go checks (also run by --checks-only): no failed migration, the guard graph (10 entities,
#                      enforce, edges, trigger, a fingerprint), row security, SECURITY DEFINER count, the S7.1 money-table revokes,
#                      grants, partitions, no is_verified column, and `verify-v2-migration.sh plan` (see deviations R5.2: its other modes
#                      need a pre-S2.2 snapshot that production no longer has).
#   5  outbox drain    what the migrations queued, then the drain loop through the staging API (limit 500, as many calls as it takes),
#                      timed, per kind, with what ended `done` and what was parked. Needs REHEARSE_DRAIN_EXEC (a command prefix that runs
#                      a command INSIDE the api container, because /internal/* is not public); otherwise it prints "NOT RUN".
#   6  hygiene         the log is searched for e-mail addresses and phone numbers; it fails if it finds one.
#
# SAFETY. It writes to the database it is aimed at (it applies the migrations). So it refuses unless ALL of: the database carries the
# staging marker (`ALTER DATABASE gezalink SET gezalink.environment = 'staging'`); REHEARSE_TARGET, typed again, equals host:port/db of
# the URL; the host is not the production VPS; profiles hold no e-mail outside @staging.invalid and the session, push-token and signing-key
# tables are empty (the dump was anonymized); no application role is connected. --checks-only is the one mode that skips the marker and
# the anonymity test, because it only reads (the session is default_transaction_read_only); the target is still typed.
# It never reads a .env file. The URL comes only from REHEARSE_DIRECT_URL.
#
# Exit status: 0 = every check passed; 1 = at least one failed (read the log); 2 = bad usage or a refused target.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
MIGRATIONS_DIR="$REPO/packages/database/prisma/migrations"
GUARD_EXPECTED="${REHEARSE_GUARD_EXPECTED:-$REPO/docs/dec_13/rehearsal/guard-graph-expected.tsv}"
PROD_HOSTS_RE='161\.97\.86\.152|gezalink\.et|dangts'

OUT="" PROBE=1 DRAIN=1 CHECKS_ONLY=0 DRAIN_ONLY=0 SNAPSHOT_ONLY=0 ROLE="gezalink_owner"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="${2:?--out needs a directory}"; shift ;;
    --no-probe) PROBE=0 ;;
    --skip-drain) DRAIN=0 ;;
    --role) ROLE="${2:?--role needs a role name or none}"; shift ;;
    --checks-only) CHECKS_ONLY=1 ;;
    --drain-only) DRAIN_ONLY=1 ;;
    --snapshot-only) CHECKS_ONLY=1; SNAPSHOT_ONLY=1 ;;
    -h|--help) sed -n '2,47p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

URL="${REHEARSE_DIRECT_URL:-}"
[[ -n "$URL" ]] || { echo "error: set REHEARSE_DIRECT_URL (it never defaults, so it cannot fall through to a .env)" >&2; exit 2; }
HOSTPORT="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@/]*@)?(\[[^]]+\]|[^:/?]+)(:([0-9]+))?/.*#\2:\4#')"
HOST="${HOSTPORT%%:*}"; PORT="${HOSTPORT##*:}"; PORT="${PORT:-5432}"
DB="$(printf '%s' "${URL%%\?*}" | sed -E 's#.*/([^/]+)$#\1#')"
TARGET="$HOST:$PORT/$DB"
[[ "${REHEARSE_TARGET:-}" == "$TARGET" ]] || { echo "error: REHEARSE_TARGET must be exactly '$TARGET' (the target in REHEARSE_DIRECT_URL, typed again on purpose); got '${REHEARSE_TARGET:-}'" >&2; exit 2; }
if printf '%s' "$URL" | grep -qE "$PROD_HOSTS_RE"; then echo "error: the URL names the production VPS or domain. Refusing." >&2; exit 2; fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
COMMIT="$(git -C "$REPO" rev-parse --short=9 HEAD 2>/dev/null || echo unknown)"
OUT="${OUT:-$REPO/docs/dec_13/rehearsal/$STAMP-$COMMIT$([[ $CHECKS_ONLY -eq 1 ]] && echo -checks)}"
mkdir -p "$OUT"
LOG="$OUT/rehearsal.log"
exec > >(tee -a "$LOG") 2>&1

command -v psql >/dev/null || { echo "psql not found" >&2; exit 2; }

if [[ $CHECKS_ONLY -eq 1 ]]; then export PGOPTIONS="-c default_transaction_read_only=on"; fi
q()  { psql "$URL" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -A -t -F $'\t' -c "$1"; }

FAIL=0
ok()   { printf '   ok    %s\n' "$*"; }
bad()  { printf '   FAIL  %s\n' "$*"; FAIL=$((FAIL + 1)); }
note() { printf '   note  %s\n' "$*"; }
head_() { printf '\n== %s   [+%ss]\n' "$*" "$(( $(date +%s) - T_START ))"; }
check() { # check <label> <sql returning t/f>
  local got; got="$(q "$2" 2>&1 | tail -n 1)"
  if [[ "$got" == "t" ]]; then ok "$1"; else bad "$1 (got: ${got:-nothing})"; fi
}
T_START=$(date +%s)
SUMMARY="$OUT/summary.tsv"; : > "$SUMMARY"
sum() { printf '%s\t%s\n' "$1" "$2" >> "$SUMMARY"; }

echo "dec-13 R5.2 rehearse-release   $(date -u +%FT%TZ)"
echo "target   : $TARGET   (user $(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^:@/]*).*#\1#'), password not printed)"
echo "mode     : $([[ $CHECKS_ONLY -eq 1 ]] && echo 'checks-only (read only)' || echo 'full rehearsal (applies the migrations)')"
echo "output   : $OUT"

# ====================================================================================================================================
head_ "0. preflight"
SRV="$(q "select current_setting('server_version')" 2>&1)" || { echo "cannot connect: $SRV" >&2; exit 2; }
sum server_version "$SRV"
[[ "$SRV" == 17.* ]] && ok "Postgres $SRV" || bad "Postgres $SRV (production is 17)"
echo "   tools : $(psql --version | head -1); node $(node -v 2>/dev/null || echo '-'); pnpm $(pnpm -v 2>/dev/null || echo '-'); host $(uname -sr)"
echo "   server: shared_buffers $(q "show shared_buffers"), work_mem $(q "show work_mem"), max_wal_size $(q "show max_wal_size"), maintenance_work_mem $(q "show maintenance_work_mem")"
echo "   commit: $(git -C "$REPO" rev-parse HEAD 2>/dev/null)   branch $(git -C "$REPO" rev-parse --abbrev-ref HEAD 2>/dev/null)"
DIRTY="$(git -C "$REPO" status --porcelain -- packages/database apps infra packages 2>/dev/null | wc -l | tr -d ' ')"
sum commit "$(git -C "$REPO" rev-parse HEAD 2>/dev/null)"
if [[ "$DIRTY" == "0" ]]; then ok "no uncommitted change under apps/, packages/, infra/"; else bad "$DIRTY uncommitted path(s) under apps/, packages/, infra/: the rehearsal must run the release commit exactly"; fi

if [[ $CHECKS_ONLY -eq 0 ]]; then
  [[ "$(q "select coalesce(current_setting('gezalink.environment', true), '')")" == "staging" ]] \
    && ok "database carries the staging marker" \
    || { echo "error: database '$DB' has no staging marker. Refusing (ALTER DATABASE $DB SET gezalink.environment = 'staging' on STAGING only)." >&2; exit 2; }
  [[ "$(q "select current_setting('is_superuser')")" == "on" ]] && ok "superuser (needed for SET ROLE, database settings, the sampler)" || { echo "error: the URL's user is not a superuser" >&2; exit 2; }
  # anonymized: a content test, so a forgotten script is caught
  leak="$(q "select (select count(*) from public.profiles where email is not null and email not like '%@staging.invalid')
                  + (select count(*) from public.ba_user where email not like '%@staging.invalid')
                  + (select count(*) from public.device_push_tokens) + (select count(*) from public.ba_session)
                  + (select count(*) from public.ba_jwks) + (select count(*) from public.push_subscriptions)" 2>&1)"
  if [[ "$leak" == "0" ]]; then ok "anonymized: no e-mail outside @staging.invalid, and no session, push token or signing key"; else echo "error: this database is not anonymized (check count $leak). Run infra/scripts/anonymize-dump.sql first. Refusing." >&2; exit 2; fi
  apps="$(q "select count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend' and usename not in (current_user)")"
  if [[ $DRAIN_ONLY -eq 1 ]]; then note "drain-only: the api is expected to be connected";
  elif [[ "$apps" == "0" ]]; then ok "no other session connected (the application containers are stopped, as in the production window)"; else bad "$apps other session(s) connected; stop the api, portal and scheduler containers (the production window has no traffic)"; fi
fi

[[ $DRAIN_ONLY -eq 1 ]] && note "drain-only mode: sections 1 to 4 are skipped"
echo "   repo migrations: $(ls "$MIGRATIONS_DIR" | grep -c '^[0-9]') folders; newest $(ls "$MIGRATIONS_DIR" | grep '^[0-9]' | tail -1)"
HAS_PM="$(q "select to_regclass('public._prisma_migrations') is not null")"
[[ "$HAS_PM" == "t" ]] && ok "_prisma_migrations present" || { echo "error: no _prisma_migrations: not a restore of production" >&2; exit 2; }

# ====================================================================================================================================
counts() { # counts <file>: schema.table <TAB> exact row count, for every base table of public and archive_v1
  q "select n.nspname || '.' || c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and not c.relispartition and n.nspname in ('public', 'archive_v1') order by 1" > "$1"
}
fingerprints() { # fingerprints <file>: count and md5 of the ids of the core tables
  : > "$1"
  for t in profiles ba_user listings listing_media sub_cities; do
    [[ "$(q "select to_regclass('public.$t') is not null")" == "t" ]] || continue
    printf '%s\t%s\n' "$t" "$(q "select count(*) || ' ' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.$t")" >> "$1"
  done
}
owners() { # owners <file>: owner and kind and count, public schema
  q "select 'table' k, tableowner o, count(*) from pg_tables where schemaname = 'public' group by 2
     union all select 'function', pg_get_userbyid(proowner), count(*) from pg_proc where pronamespace = 'public'::regnamespace group by 2
     union all select 'type', pg_get_userbyid(typowner), count(*) from pg_type where typnamespace = 'public'::regnamespace and typtype in ('e', 'c', 'd') and typname not like '\_%' and typrelid = 0 group by 2
     union all select 'view', viewowner, count(*) from pg_views where schemaname = 'public' group by 2
     union all select 'sequence', sequenceowner, count(*) from pg_sequences where schemaname = 'public' group by 2 order by 1, 2" > "$1"
}

structural_checks() {
  head_ "structural checks (the go / no-go list)"
  check "no failed or half-applied migration in _prisma_migrations" "select not exists (select 1 from public._prisma_migrations where finished_at is null and rolled_back_at is null)"
  check "no rolled-back migration left unresolved" "select not exists (select 1 from public._prisma_migrations where rolled_back_at is not null and not exists (select 1 from public._prisma_migrations m2 where m2.migration_name = _prisma_migrations.migration_name and m2.finished_at is not null))"
  local newest_repo; newest_repo="$(ls "$MIGRATIONS_DIR" | grep '^[0-9]' | tail -1)"
  check "the newest migration of this checkout ($newest_repo) is recorded as applied" "select exists (select 1 from public._prisma_migrations where migration_name = '$newest_repo' and finished_at is not null and rolled_back_at is null)"
  local missing; missing="$(comm -13 <(q "select migration_name from public._prisma_migrations where finished_at is not null and rolled_back_at is null" | sort) <(ls "$MIGRATIONS_DIR" | grep '^[0-9]' | sort))"
  if [[ -z "$missing" ]]; then ok "every migration folder of this checkout is recorded (set comparison, not just the newest)"; else bad "folders not recorded as applied: $(echo $missing)"; fi

  # --- the status guard graph ---
  local ents="boost conversation entitlement listing listing_revision offer order subscription verification viewing"
  local got; got="$(q "select string_agg(entity, ' ' order by entity) from public.workflow_guard_mode")"
  [[ "$got" == "$ents" ]] && ok "guard entities: $got" || bad "guard entities differ. expected '$ents', got '$got'"
  check "every guard entity is in mode enforce" "select count(*) = 10 and bool_and(mode = 'enforce') from public.workflow_guard_mode"
  check "every guard entity has edges, and every edge's entity has a mode row" "select (select bool_and(exists (select 1 from public.workflow_transitions t where t.entity = m.entity)) from public.workflow_guard_mode m) and not exists (select 1 from public.workflow_transitions t where not exists (select 1 from public.workflow_guard_mode m where m.entity = t.entity))"
  check "the guard trigger is attached to 10 status tables" "select count(distinct tgrelid) = 10 from pg_trigger where tgfoid = 'public.fn_guard_status_transition'::regproc and not tgisinternal"
  check "every guard trigger is enabled" "select count(*) > 0 and bool_and(tgenabled = 'O') from pg_trigger where tgfoid = 'public.fn_guard_status_transition'::regproc and not tgisinternal"
  check "listing: no edge leaves a terminal state (removed, archived)" "select not exists (select 1 from public.workflow_transitions where entity = 'listing' and from_status in ('removed', 'archived'))"
  q "select entity, count(*), md5(string_agg(from_status || '>' || to_status, ',' order by from_status, to_status)) from public.workflow_transitions group by 1 order by 1" > "$OUT/guard-graph.tsv"
  echo "   guard graph (entity, edges, fingerprint) -> $OUT/guard-graph.tsv"; sed 's/^/        /' "$OUT/guard-graph.tsv"
  if [[ -f "$GUARD_EXPECTED" ]]; then
    if diff <(cat "$GUARD_EXPECTED") "$OUT/guard-graph.tsv" >/dev/null; then ok "guard graph equals $(basename "$GUARD_EXPECTED") (built from this commit's migrations)"; else bad "guard graph differs from $GUARD_EXPECTED:"; diff "$GUARD_EXPECTED" "$OUT/guard-graph.tsv" | sed 's/^/        /'; fi
  else note "no $GUARD_EXPECTED to compare the guard graph with"; fi

  # --- the security model (restore-drill.sh's checks, plus S7.1) ---
  check "row security on profiles, listings, messages, orders" "select bool_and(relrowsecurity) from pg_class where oid in ('public.profiles'::regclass, 'public.listings'::regclass, 'public.messages'::regclass, 'public.orders'::regclass)"
  check "SECURITY DEFINER functions: at least 200" "select count(*) >= 200 from pg_proc where pronamespace = 'public'::regnamespace and prosecdef"
  check "the doors exist (_move_listing, _transition_listing, _move_order, _send_message, _move_revision, _move_verification)" "select count(distinct proname) = 6 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_move_listing', '_transition_listing', '_move_order', '_send_message', '_move_revision', '_move_verification')"
  check "grants kept: authenticated may run _send_message" "select has_function_privilege('authenticated', 'public._send_message(uuid,text,text[],uuid)', 'EXECUTE')"
  check "grants kept: anon reads mobile_listings, not profiles" "select has_table_privilege('anon', 'public.mobile_listings', 'SELECT') and not has_table_privilege('anon', 'public.profiles', 'SELECT')"
  check "S7.1: no application role can UPDATE, DELETE or TRUNCATE a money table" "select not exists (select 1 from unnest(array['orders','order_items','payments','payment_receipts','invoices','invoice_counters','entitlements','entitlement_ledger','subscriptions','subscription_payments','listing_boosts','catalog_prices','contact_reveals']) t, unnest(array['service_role','authenticated','anon']) r, unnest(array['UPDATE','DELETE','TRUNCATE']) p where to_regclass('public.' || t) is not null and has_table_privilege(r, 'public.' || t, p))"
  check "service_role keeps BYPASSRLS (the owner and the app depend on it)" "select rolbypassrls from pg_roles where rolname = 'service_role'"
  check "listing_events partitions attached (at least 2 months and the default)" "select count(*) >= 3 from pg_inherits where inhparent = 'public.listing_events'::regclass"
  check "no is_verified-style column anywhere in public" "select not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name ~* '^is_verified$|_verified_flag')"
  check "job_outbox has the dead-letter columns' consumers (R4.1 functions exist)" "select count(*) = 2 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_outbox_deferred_summary', '_outbox_replay')"
  note "feature flags ON: $(q "select coalesce(string_agg(key, ' ' order by key), '(none)') from public.feature_flags where enabled" 2>&1 | tail -1) (the release plan names the ones that may be on at launch)"
  note "billing_enforce = $(q "select coalesce(billing_enforce::text, 'null') from public.system_configuration order by created_at desc limit 1" 2>&1 | tail -1)"
  echo "   verify-v2-migration.sh plan (no database):"
  if "$HERE/verify-v2-migration.sh" plan > "$OUT/verify-v2-plan.txt" 2>&1; then ok "verify-v2-migration.sh plan: PASS"; else bad "verify-v2-migration.sh plan failed (see verify-v2-plan.txt)"; fi
}

# ====================================================================================================================================
if [[ $CHECKS_ONLY -eq 1 ]]; then
  head_ "counts (read only)"
  counts "$OUT/counts-now.tsv"; fingerprints "$OUT/fingerprints-now.tsv"
  echo "   $(wc -l < "$OUT/counts-now.tsv" | tr -d ' ') tables counted -> $OUT/counts-now.tsv"; cat "$OUT/fingerprints-now.tsv" | sed 's/^/        /'
  owners "$OUT/owners-now.tsv"; sed 's/^/        /' "$OUT/owners-now.tsv"
  [[ $SNAPSHOT_ONLY -eq 1 ]] && { echo; echo "snapshot written to $OUT (compare two with: diff <(sort A/counts-now.tsv) <(sort B/counts-now.tsv))"; exit 0; }
  structural_checks
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS (checks only)" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0 ? 1 : 0))
fi

if [[ $DRAIN_ONLY -eq 0 ]]; then
# ====================================================================================================================================
head_ "1. before"
STATUS_BEFORE="$OUT/migrate-status-before.txt"
( cd "$REPO" && DIRECT_URL="$URL" DATABASE_URL="$URL" pnpm --filter @Gezalink/database exec prisma migrate status ) > "$STATUS_BEFORE" 2>&1
STATUS_RC=$?
echo "   prisma migrate status: exit $STATUS_RC ($([[ $STATUS_RC -eq 1 ]] && echo 'non-zero is expected while migrations are pending' || echo 'zero would mean nothing is pending')); $(grep -E 'migrations found|not yet been applied|up to date' "$STATUS_BEFORE" | tr '\n' ';' | cut -c1-200)"
q "select migration_name from public._prisma_migrations where finished_at is not null and rolled_back_at is null order by 1" > "$OUT/recorded-before.txt"
ls "$MIGRATIONS_DIR" | grep '^[0-9]' | sort > "$OUT/repo-migrations.txt"
comm -13 "$OUT/recorded-before.txt" "$OUT/repo-migrations.txt" > "$OUT/pending.txt"
NPEND="$(wc -l < "$OUT/pending.txt" | tr -d ' ')"
echo "   recorded: $(wc -l < "$OUT/recorded-before.txt" | tr -d ' ')   repo folders: $(wc -l < "$OUT/repo-migrations.txt" | tr -d ' ')   PENDING (to be applied): $NPEND"
sed 's/^/        /' "$OUT/pending.txt"
sum pending_migrations "$NPEND"
printf '   checksums of the pending files (sha256, first 12):\n'
while read -r m; do printf '        %s  %s\n' "$(sha256sum "$MIGRATIONS_DIR/$m/migration.sql" | cut -c1-12)" "$m"; done < "$OUT/pending.txt" | tee "$OUT/pending-checksums.txt" >/dev/null
sed -n '1,200p' "$OUT/pending-checksums.txt"
note "recorded but absent from this checkout (history, expected): $(comm -23 "$OUT/recorded-before.txt" "$OUT/repo-migrations.txt" | wc -l | tr -d ' ')"
[[ "$NPEND" -gt 0 ]] && ok "$NPEND pending migration(s)" || bad "nothing is pending: this is not a pre-deploy copy of production"
PROBLEM="$(comm -12 "$OUT/recorded-before.txt" "$OUT/repo-migrations.txt" | head -3 | tr '\n' ' ')"
note "recorded and present in this checkout: ${PROBLEM:-none}(the baseline row recorded by the old baseline carries another checksum; migrate deploy does not compare it, S2.5)"

counts "$OUT/counts-before.tsv"; fingerprints "$OUT/fingerprints-before.tsv"; owners "$OUT/owners-before.tsv"
echo "   $(wc -l < "$OUT/counts-before.tsv" | tr -d ' ') tables counted, $(awk -F'\t' '{s += $2} END {print s + 0}' "$OUT/counts-before.tsv") rows, database $(q "select pg_size_pretty(pg_database_size(current_database()))")"
for t in profiles ba_user listings listing_media job_outbox audit_logs; do printf '        %-20s %s\n' "$t" "$(awk -F'\t' -v t="public.$t" '$1 == t {print $2}' "$OUT/counts-before.tsv")"; done
sum rows_before "$(awk -F'\t' '{s += $2} END {print s + 0}' "$OUT/counts-before.tsv")"
sum db_size_before "$(q "select pg_database_size(current_database())")"
echo "   owners of public objects before:"; sed 's/^/        /' "$OUT/owners-before.tsv"
echo "   listings by status:"; q "select status::text, count(*) from public.listings group by 1 order by 1" | sed 's/^/        /'
IMG="$(q "select count(*) from public.listing_media m join public.listings l on l.id = m.listing_id where m.media_type = 'image' and l.deleted_at is null and l.status::text not in ('rented', 'sold', 'removed', 'archived')")"
if grep -qx '20261201180000_v2_listing_checks' "$OUT/pending.txt"; then
  echo "   photos the S3.2 migration will queue for analysis (images of listings not closed): $IMG"; sum expected_analyze_jobs "$IMG"
else
  # S3.2 is the only migration that queues one analyze job per photo; once it is recorded (production has had it since 2026-12-05) a deploy queues none
  echo "   the S3.2 migration (one listing_media.analyze job per photo) is not pending: this deploy is expected to queue none (photos of listings not closed now: $IMG)"; IMG=""; sum expected_analyze_jobs 0
fi
PENDING_BEFORE="$(q "select count(*) from public.job_outbox where done_at is null")"
echo "   job_outbox rows not done before the deploy: $PENDING_BEFORE (anonymize-dump empties it, so this should be 0)"

# --- server-side logging for the run (database level: only new connections, so Prisma's pick it up; reset by the trap) ---
cleanup() {
  : > "$OUT/.stop" 2>/dev/null || true
  [[ -n "${SAMPLER_PID:-}" ]] && kill "$SAMPLER_PID" 2>/dev/null
  [[ -n "${PROBER_PID:-}" ]] && kill "$PROBER_PID" 2>/dev/null
  if [[ $CHECKS_ONLY -eq 0 ]]; then
    psql "$URL" -X -q --no-psqlrc -c "alter database \"$DB\" reset log_min_duration_statement" -c "alter database \"$DB\" reset log_lock_waits" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
q "alter database \"$DB\" set log_min_duration_statement = 500" >/dev/null
q "alter database \"$DB\" set log_lock_waits = on" >/dev/null
note "server log: statements over 500 ms and lock waits over deadlock_timeout ($(q "show deadlock_timeout")) are logged. Collect them from the host with:  docker logs --since <start time below> gezalink-staging-postgres-1 2>&1 | grep -E 'duration:|still waiting|acquired'"

# ====================================================================================================================================
head_ "2. migrate deploy"
rm -f "$OUT/.stop"
SAMPLES="$OUT/lock-samples.tsv"; PROBES="$OUT/probes.tsv"; : > "$SAMPLES"; : > "$PROBES"

sampler() {
  while [[ ! -e "$OUT/.stop" ]]; do
    psql "$URL" -X -q --no-psqlrc -A -t -F $'\t' -c "
      select to_char(clock_timestamp(), 'HH24:MI:SS.MS'), 'HELD', l.pid, l.mode, l.relation::regclass::text, coalesce(left(regexp_replace(a.query, '\s+', ' ', 'g'), 110), '')
        from pg_locks l join pg_stat_activity a on a.pid = l.pid
       where l.locktype = 'relation' and l.granted and l.mode in ('ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
         and l.pid <> pg_backend_pid() and a.datname = current_database() and a.backend_type = 'client backend'
         and l.relation in (select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p'))
      union all
      select to_char(clock_timestamp(), 'HH24:MI:SS.MS'), 'WAIT', a.pid, coalesce(array_to_string(pg_blocking_pids(a.pid), ','), ''), '', coalesce(left(regexp_replace(a.query, '\s+', ' ', 'g'), 110), '')
        from pg_stat_activity a where a.wait_event_type = 'Lock' and a.datname = current_database() and a.pid <> pg_backend_pid()" 2>/dev/null >> "$SAMPLES"
    sleep 0.2
  done
}
prober() {
  while [[ ! -e "$OUT/.stop" ]]; do
    psql "$URL" -X -q --no-psqlrc -A -t 2>&1 >/dev/null <<'SQL' | sed -n 's/.*NOTICE:  probe|/probe|/p' >> "$PROBES"
set lock_timeout = '100ms';
do $$
declare spec text; tbl text; mode text; t0 timestamptz;
begin
  foreach spec in array array['listings:ROW EXCLUSIVE', 'listing_media:ROW EXCLUSIVE', 'profiles:ROW EXCLUSIVE', 'ba_session:ROW EXCLUSIVE', 'listings:ACCESS SHARE'] loop
    tbl := split_part(spec, ':', 1); mode := split_part(spec, ':', 2);
    continue when to_regclass('public.' || tbl) is null;
    t0 := clock_timestamp();
    begin
      execute format('lock table public.%I in %s mode', tbl, mode);
      raise notice 'probe|%|%|ok|%', to_char(t0, 'HH24:MI:SS.MS'), tbl || ':' || (case mode when 'ACCESS SHARE' then 'read' else 'write' end), 0;
    exception when lock_not_available then
      raise notice 'probe|%|%|blocked|%', to_char(t0, 'HH24:MI:SS.MS'), tbl || ':' || (case mode when 'ACCESS SHARE' then 'read' else 'write' end), 0;
    end;
  end loop;
end $$;
SQL
    sleep 0.1
  done
}
sampler & SAMPLER_PID=$!
if [[ $PROBE -eq 1 ]]; then prober & PROBER_PID=$!; else note "lock probe disabled (--no-probe)"; fi
sleep 1

PRISMA_URL="$URL"
if [[ "$ROLE" != "none" ]]; then
  sep='?'; [[ "$URL" == *\?* ]] && sep='&'
  PRISMA_URL="${URL}${sep}options=-c%20role%3D${ROLE}"
  echo "   migrations run as role $ROLE (SET ROLE at session start through the connection's options): new objects keep the owner production has"
else
  echo "   migrations run as the login role itself (--role none): new objects will be owned by it"
fi
DEPLOY_START_ISO="$(date -u +%FT%TZ)"; echo "   start (UTC): $DEPLOY_START_ISO   <- use it for the server log"; sum deploy_start_utc "$DEPLOY_START_ISO"
T0_MS=$(date +%s%3N)
( cd "$REPO" && DIRECT_URL="$PRISMA_URL" DATABASE_URL="$PRISMA_URL" pnpm --filter @Gezalink/database db:migrate:deploy ) > "$OUT/migrate-deploy.txt" 2>&1
DEPLOY_RC=$?
T1_MS=$(date +%s%3N)
sleep 1; : > "$OUT/.stop"; sleep 0.6
DEPLOY_MS=$((T1_MS - T0_MS))
sum deploy_wall_ms "$DEPLOY_MS"; sum deploy_exit "$DEPLOY_RC"
if [[ $DEPLOY_RC -eq 0 ]]; then ok "prisma migrate deploy exit 0 in ${DEPLOY_MS} ms (wall clock, including Prisma start-up)"; else bad "prisma migrate deploy exit $DEPLOY_RC after ${DEPLOY_MS} ms. Last lines:"; tail -25 "$OUT/migrate-deploy.txt" | sed 's/^/        /'; fi
grep -E 'applied|Applying|All migrations' "$OUT/migrate-deploy.txt" | tail -3 | sed 's/^/        /'

echo "   per migration (from _prisma_migrations: finished_at - started_at):"
q "select to_char(started_at, 'HH24:MI:SS.MS'), migration_name, round(extract(epoch from (finished_at - started_at)) * 1000)::bigint
     from public._prisma_migrations where migration_name = any (string_to_array('$(paste -sd, "$OUT/pending.txt")', ',')) order by started_at, migration_name" > "$OUT/migration-timings.tsv"
awk -F'\t' '{printf "        %-12s %-58s %8d ms\n", $1, $2, $3}' "$OUT/migration-timings.tsv"
SUMMS="$(awk -F'\t' '{s += $3} END {print s + 0}' "$OUT/migration-timings.tsv")"; NAPPLIED="$(wc -l < "$OUT/migration-timings.tsv" | tr -d ' ')"
echo "   $NAPPLIED of $NPEND pending migrations recorded; sum of their own durations ${SUMMS} ms; slowest 5:"
sort -t$'\t' -k3 -nr "$OUT/migration-timings.tsv" | head -5 | awk -F'\t' '{printf "        %8d ms  %s\n", $3, $2}'
sum migrations_applied "$NAPPLIED"; sum migrations_sum_ms "$SUMMS"
[[ "$NAPPLIED" == "$NPEND" ]] && ok "every pending migration was applied" || bad "$NAPPLIED applied, $NPEND pending"

echo "   locks: strong locks held on public tables during the deploy (HELD samples, 0.2 s apart), per table and mode:"
awk -F'\t' '
  function secs(t,  a) { split(t, a, /[:.]/); return a[1]*3600 + a[2]*60 + a[3] + a[4]/1000 }
  $2 == "HELD" { k = $5 "\t" $4; n[k]++; if (!(k in first)) { first[k] = secs($1); q[k] = $6 } last[k] = secs($1) }
  END { for (k in n) printf "%d\t%.1f\t%s\t%s\n", n[k], last[k] - first[k], k, substr(q[k], 1, 70) }' "$SAMPLES" | sort -nr | head -15 \
  | awk -F'\t' '{printf "        %4d samples, span %5.1f s   %-34s %-22s %s\n", $1, $2, $3, $4, $5}'
[[ -s "$SAMPLES" ]] || echo "        (none sampled: every strong lock was held for less than the sampling gap)"
NW="$(awk -F'\t' '$2 == "WAIT"' "$SAMPLES" | wc -l | tr -d ' ')"; sum lock_wait_samples "$NW"
echo "   sessions seen WAITING on a lock: $NW sample(s) (only the migration session and the probe should ever wait)"
if [[ $PROBE -eq 1 ]]; then
  echo "   writer probe: a lock request with a 100 ms timeout every ~0.35 s (blocked = a writer or reader would have waited):"
  awk -F'|' '
    function secs(t,  a) { split(t, a, /[:.]/); return a[1]*3600 + a[2]*60 + a[3] + a[4]/1000 }
    $1 == "probe" { tag = $3; tot[tag]++; if ($4 == "blocked") { b[tag]++; ts = secs($2); if (!(tag in lastb) || ts - lastb[tag] > 1) { run[tag] = 0; start[tag] = ts } lastb[tag] = ts; d = lastb[tag] - start[tag] + 0.35; if (d > worst[tag]) worst[tag] = d } }
    END { for (t in tot) printf "        %-22s %5d probes, %4d blocked, longest blocked stretch ~%.1f s\n", t, tot[t], b[t], worst[t] }' "$PROBES" | sort
  [[ -s "$PROBES" ]] || bad "the probe recorded nothing"
fi
if grep -q "still waiting\|lock" "$OUT/migrate-deploy.txt" 2>/dev/null; then note "the deploy output mentions a lock; read $OUT/migrate-deploy.txt"; fi

# ====================================================================================================================================
head_ "3. after"
counts "$OUT/counts-after.tsv"; fingerprints "$OUT/fingerprints-after.tsv"; owners "$OUT/owners-after.tsv"
sum rows_after "$(awk -F'\t' '{s += $2} END {print s + 0}' "$OUT/counts-after.tsv")"; sum db_size_after "$(q "select pg_database_size(current_database())")"
echo "   $(wc -l < "$OUT/counts-after.tsv" | tr -d ' ') tables, $(awk -F'\t' '{s += $2} END {print s + 0}' "$OUT/counts-after.tsv") rows, database $(q "select pg_size_pretty(pg_database_size(current_database()))")"
echo "   row counts that changed (before -> after):"
awk -F'\t' 'NR == FNR { b[$1] = $2; next } { a[$1] = $2 } END { for (t in a) if (!(t in b)) printf "%s\t-\t%s\n", t, a[t]; else if (a[t] != b[t]) printf "%s\t%s\t%s\n", t, b[t], a[t]; for (t in b) if (!(t in a)) printf "%s\t%s\t-\n", t, b[t] }' "$OUT/counts-before.tsv" "$OUT/counts-after.tsv" | sort > "$OUT/counts-changed.tsv"
awk -F'\t' '$2 != "-" {printf "        %-48s %8s -> %-8s\n", $1, $2, $3}' "$OUT/counts-changed.tsv"
echo "   new tables: $(awk -F'\t' '$2 == "-"' "$OUT/counts-changed.tsv" | wc -l | tr -d ' ') (all start empty unless a migration filled them; the non-empty ones:)"
awk -F'\t' '$2 == "-" && $3 != "0" {printf "        %-48s %8s rows\n", $1, $3}' "$OUT/counts-changed.tsv"
echo "   tables that must keep their row count (no migration deletes or adds a person, a listing or a photo):"
for t in profiles ba_user ba_account listings listing_media property_metadata cities sub_cities user_favorites listing_price_history agency_profiles; do
  b="$(awk -F'\t' -v t="public.$t" '$1 == t {print $2}' "$OUT/counts-before.tsv")"; a="$(awk -F'\t' -v t="public.$t" '$1 == t {print $2}' "$OUT/counts-after.tsv")"
  [[ -z "$b" ]] && continue
  if [[ "$a" == "$b" ]]; then ok "$t: $b = $a"; else bad "$t changed: $b -> ${a:-gone}"; fi
done
if diff <(grep -E '^(profiles|ba_user|listings|listing_media|sub_cities)\s' "$OUT/fingerprints-before.tsv" | sort) <(grep -E '^(profiles|ba_user|listings|listing_media|sub_cities)\s' "$OUT/fingerprints-after.tsv" | sort) >/dev/null; then
  ok "the id sets of profiles, ba_user, listings, listing_media and sub_cities are identical (count and md5)"; else bad "an id set changed:"; diff "$OUT/fingerprints-before.tsv" "$OUT/fingerprints-after.tsv" | sed 's/^/        /'; fi
echo "   listings by status after:"; q "select status::text, count(*) from public.listings group by 1 order by 1" | sed 's/^/        /'
echo "   owners of public objects after:"; sed 's/^/        /' "$OUT/owners-after.tsv"
if [[ "$ROLE" != "none" ]]; then
  OTHER="$(awk -F'\t' -v r="$ROLE" '$2 != r {s += $3} END {print s + 0}' "$OUT/owners-after.tsv")"
  [[ "$OTHER" == "0" ]] && ok "every table, function, type, view and sequence in public is owned by $ROLE" || bad "$OTHER object(s) in public are not owned by $ROLE"
fi

structural_checks

fi   # DRAIN_ONLY

# ====================================================================================================================================
head_ "5. outbox: what the migrations queued, and the drain"
q "select kind, count(*) filter (where done_at is null and deferred_at is null) pending, count(*) filter (where done_at is not null) done, count(*) filter (where deferred_at is not null and done_at is null) parked from public.job_outbox group by 1 order by 1" > "$OUT/outbox-before-drain.tsv"
printf '   %-34s %8s %8s %8s\n' kind pending done parked; awk -F'\t' '{printf "   %-34s %8s %8s %8s\n", $1, $2, $3, $4}' "$OUT/outbox-before-drain.tsv"
QUEUED="$(awk -F'\t' '{s += $2} END {print s + 0}' "$OUT/outbox-before-drain.tsv")"; sum outbox_pending_after_deploy "$QUEUED"
ANA="$(awk -F'\t' '$1 == "listing_media.analyze" {print $2}' "$OUT/outbox-before-drain.tsv")"; ANA="${ANA:-0}"
if [[ -z "${IMG:-}" && -n "${NPEND:-}" && -f "$OUT/pending.txt" ]] && ! grep -qx '20261201180000_v2_listing_checks' "$OUT/pending.txt"; then
  if [[ "$ANA" == "0" ]]; then ok "no listing_media.analyze job queued (S3.2 is already applied, none expected)"; else bad "$ANA analyze jobs queued by a deploy that does not carry S3.2"; fi
elif [[ -z "${IMG:-}" ]]; then note "analyze jobs queued: $ANA (no before-count in this mode)"
elif [[ "$ANA" == "$IMG" ]]; then ok "listing_media.analyze jobs ($ANA) = photos of live listings counted before the deploy"; else bad "analyze jobs $ANA, expected $IMG (photos of listings not closed)"; fi
echo "   at the scheduler's own pace (limit 50 every 5 minutes) the backlog of $QUEUED jobs takes $(( (QUEUED + 49) / 50 * 5 )) minutes; one call at limit 500 takes the loop below"

if [[ $DRAIN -eq 0 ]]; then
  note "drain NOT RUN (--skip-drain)"
elif [[ -z "${REHEARSE_DRAIN_EXEC:-}" ]]; then
  note "drain NOT RUN: set REHEARSE_DRAIN_EXEC to a command prefix that runs a command inside the staging api container, e.g."
  note "  REHEARSE_DRAIN_EXEC='ssh <user>@<staging-host> docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml exec -T api'"
  note "  (the api container holds CRON_SECRET; /internal/* is not public; stop the scheduler first so only this loop drains)"
else
  note "STOP THE SCHEDULER before this step, or its own drain (limit 50 every 5 minutes) shares the work and the time is not the loop's"
  DRAINLOG="$OUT/drain.tsv"; : > "$DRAINLOG"
  d_claimed=0; d_handled=0; d_failed=0; d_deferred=0; d_calls=0; stall=0
  D0=$(date +%s%3N)
  while :; do
    # the command goes in on stdin (`sh -s`), so no quoting has to survive ssh; $CRON_SECRET is expanded by the shell inside the container
    resp="$(printf '%s\n' 'wget -qO- --header "content-type: application/json" --header "x-cron-secret: $CRON_SECRET" --post-data "{\"limit\":500}" http://127.0.0.1:4000/internal/jobs/drain' | $REHEARSE_DRAIN_EXEC sh -s 2>&1)"
    d_calls=$((d_calls + 1))
    c="$(printf '%s' "$resp" | grep -o '"claimed":[0-9]*' | head -1 | cut -d: -f2)"
    if [[ -z "$c" ]]; then bad "the drain call did not return a result (call $d_calls): $(printf '%s' "$resp" | head -c 200)"; break; fi
    h="$(printf '%s' "$resp" | grep -o '"handled":[0-9]*' | head -1 | cut -d: -f2)"; f="$(printf '%s' "$resp" | grep -o '"failed":[0-9]*' | head -1 | cut -d: -f2)"; df="$(printf '%s' "$resp" | grep -o '"deferred":[0-9]*' | head -1 | cut -d: -f2)"
    d_claimed=$((d_claimed + c)); d_handled=$((d_handled + ${h:-0})); d_failed=$((d_failed + ${f:-0})); d_deferred=$((d_deferred + ${df:-0}))
    pend="$(q "select count(*) from public.job_outbox where done_at is null and deferred_at is null")"
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(( $(date +%s%3N) - D0 ))" "$c" "${h:-0}" "${f:-0}" "${df:-0}" "$pend" >> "$DRAINLOG"
    printf '   call %3d  +%6d ms  claimed %4s handled %4s failed %4s parked %4s   still pending %s\n' "$d_calls" "$(( $(date +%s%3N) - D0 ))" "$c" "${h:-0}" "${f:-0}" "${df:-0}" "$pend"
    [[ "$pend" == "0" ]] && break
    if [[ "$c" == "0" ]]; then stall=$((stall + 1)); [[ $stall -ge 3 ]] && { bad "the drain claims nothing but $pend job(s) are pending (a kind with no handler stays pending)"; break; }; else stall=0; fi
    [[ $(( $(date +%s%3N) - D0 )) -gt 3600000 ]] && { bad "drain still running after an hour; stopped"; break; }
  done
  DMS=$(( $(date +%s%3N) - D0 ))
  sum drain_ms "$DMS"; sum drain_calls "$d_calls"; sum drain_claimed "$d_claimed"; sum drain_handled "$d_handled"; sum drain_parked "$d_deferred"
  echo "   drain: $d_calls call(s), ${DMS} ms, claims $d_claimed (a failing job is claimed again until it is parked after 5 attempts), done $d_handled, parked $d_deferred"
  q "select kind, count(*) filter (where done_at is not null) done, count(*) filter (where deferred_at is not null and done_at is null) parked, count(*) filter (where done_at is null and deferred_at is null) pending, coalesce(max(attempts), 0) max_attempts from public.job_outbox group by 1 order by 1" > "$OUT/outbox-after-drain.tsv"
  printf '   %-34s %8s %8s %8s %12s\n' kind done parked pending max_attempts; awk -F'\t' '{printf "   %-34s %8s %8s %8s %12s\n", $1, $2, $3, $4, $5}' "$OUT/outbox-after-drain.tsv"
  q "select kind, left(regexp_replace(coalesce(last_error, ''), '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'g'), 110) err, count(*) from public.job_outbox where deferred_at is not null and done_at is null group by 1, 2 order by 3 desc limit 5" | sed 's/^/        parked: /'
  note "On staging the production photos are NOT in the media bucket, so listing_media.analyze jobs fail to fetch and are parked: the time above is the queue's, not the image work's. Production's own run is the analyze work at its real pace (decide with the numbers in the runbook)."
fi

# ====================================================================================================================================
head_ "6. log hygiene (no personal data in what gets committed)"
HITS="$(cat "$OUT"/*.txt "$OUT"/*.tsv "$LOG" 2>/dev/null | grep -aoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(\+251|\b0)[79][0-9]{8}' | grep -v '@staging\.invalid\|@staging\.gezalink\.et\|^+251900' | sort -u | head -5)"
if [[ -z "$HITS" ]]; then ok "no e-mail address or phone number in the output files"; else bad "personal-looking strings in the output (count $(printf '%s\n' "$HITS" | wc -l)); read and redact before committing"; fi
rm -f "$OUT/.stop"

echo
echo "elapsed $(( $(date +%s) - T_START )) s; files in $OUT"
[[ "$FAIL" -eq 0 ]] && echo "PASS" || echo "$FAIL check(s) FAILED"
exit $((FAIL > 0 ? 1 : 0))
