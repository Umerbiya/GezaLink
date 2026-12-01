#!/usr/bin/env bash
#
# v2 S2.2 + S2.3 + S2.4 — rehearse the archive migration, the core identity/listings migration AND the visibility/mobile-views migration together on a LOCAL replica, end to
# end, including the rollback drill. They ship in one production deploy (sql_drop_list.md A.4), so they are rehearsed in one.
#
#   V2_REHEARSE_DATABASE_URL=postgres://gezalink:devpassword@localhost:55432/gezalink_s23 \
#     infra/scripts/rehearse-v2-core.sh [--prisma] [--keep-dump <path>]
#
# The database must be the v1 schema WITH ROWS:
#   CREATE DATABASE gezalink_s23 TEMPLATE gezalink_s21;
#   psql <url> -X -v ON_ERROR_STOP=1 -f infra/scripts/seed-v2-rehearsal-data.sql   # production's row counts, synthetic values
#   psql <url> -X -v ON_ERROR_STOP=1 -f infra/scripts/seed-v2-core-fixture.sql     # makes every section 4 rule match a row
#
# What it does, in order:
#   1. pg_dump -Fc of the replica (the pre-migration dump: what S2.6 takes of production first);
#   2. verify-v2-migration.sh snapshot and snapshot-core (the before counts);
#   3. applies 20261201100000_v2_archive, 20261201120000_v2_core_identity_listings, then 20261201140000_v2_visibility_and_mobile_views (psql -1 each by default; --prisma runs
#      `prisma migrate deploy` with DIRECT_URL set inline to the replica, which is what production will do);
#   4. verify (S2.2) and verify-core (S2.3);
#   5. the guard test: with the database writable, a bare `UPDATE listings SET status` and a bare `UPDATE verifications SET status`
#      must fail with illegal_transition, the sanctioned doors must work on the legal edges and fail on an illegal one, and a
#      terminal listing must have no way out (all inside a transaction that is rolled back);
#   6. RESTORE DRILL: drops the database and restores it from the dump, then restored + restored-core;
#   7. applies both migrations again on the restored database and verifies again, so the rehearsal ends migrated and has shown
#      that the rollback leaves the database re-migratable;
#   8. (when V2_REHEARSE_CLEAN_TEMPLATE names an UNSEEDED schema-only database, e.g. gezalink_s21) applies both migrations to a
#      throwaway copy of it. The seed files drop every CHECK and partial unique index in the scratch copy, so step 3 cannot
#      notice a migration that conflicts with one (S2.3 found ck_workflow_transition_entity this way); this step can.
#
# SAFETY. The host must be local, the database must be the pre-archive v1 schema, and the script never reads a .env: the URL
# comes only from V2_REHEARSE_DATABASE_URL. Step 6 DROPS THE DATABASE it is given, so point it at a scratch copy. pg_dump and
# pg_restore run inside the dev Postgres container (V2_REHEARSE_CONTAINER, default gezalink-dev-postgres) so the client matches
# the server (the host client is older than Postgres 17).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
VERIFY="$HERE/verify-v2-migration.sh"
MIGS=(20261201100000_v2_archive 20261201120000_v2_core_identity_listings 20261201140000_v2_visibility_and_mobile_views)
# S3.1 and later: migrations that live in migrations/ (they build on the v2 baseline, so production applies them in the same
# `migrate deploy` right after the three above). `--prisma` gets them from the deploy itself; the psql paths apply them here.
POST_MIGS=()
for d in "$REPO"/packages/database/prisma/migrations/*/; do
  n="$(basename "$d")"; [[ "$n" == 00000000000000_baseline || "$n" < 20261201140000 || "$n" == 20261201140000* ]] || POST_MIGS+=("$n")
done
CONTAINER="${V2_REHEARSE_CONTAINER:-gezalink-dev-postgres}"

USE_PRISMA=0 KEEP_DUMP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prisma) USE_PRISMA=1 ;;
    --keep-dump) KEEP_DUMP="${2:?--keep-dump needs a path}"; shift ;;
    -h|--help) sed -n '2,32p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

URL="${V2_REHEARSE_DATABASE_URL:-}"
[[ -n "$URL" ]] || { echo "error: set V2_REHEARSE_DATABASE_URL to a LOCAL scratch database (see the header)" >&2; exit 2; }
HOST="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@/]*@)?(\[[^]]+\]|[^:/?]+).*#\2#')"
case "$HOST" in localhost|127.0.0.1) ;; *) echo "error: host '$HOST' is not local. This script drops the database; it never runs against anything else." >&2; exit 2 ;; esac
DB="$(printf '%s' "${URL%%\?*}" | sed -E 's#.*/([^/]+)$#\1#')"
ADMIN_URL="${URL%/*}/postgres"
USER_="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^:@/]*).*#\1#')"
case "$DB" in postgres|gezalink|template0|template1) echo "error: refusing to drop the database '$DB'; use a scratch copy (gezalink_s23)" >&2; exit 2 ;; esac
docker inspect "$CONTAINER" >/dev/null 2>&1 || { echo "error: container '$CONTAINER' is not running" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
DUMP="${KEEP_DUMP:-$WORK/pre-migration.dump}"
SNAP="$WORK/source-counts.snapshot"
CORE_SNAP="$WORK/core.snapshot"
q() { psql "$URL" -X -q -v ON_ERROR_STOP=1 -A -t -c "$1"; }

step() { printf '\n\033[1m### %s\033[0m\n' "$*"; }
apply() {
  if [[ "$USE_PRISMA" == 1 ]]; then
    # DIRECT_URL inline wins over the root .env (dotenv never overrides a variable that is already set).
    # S2.5: the v2 migrations live in migrations_archive/ (the new baseline already contains their result, so a fresh
    # database must not run them). Stage them next to the baseline for this one deploy, then take them away again.
    local m staged=()
    for m in "${MIGS[@]}"; do
      cp -r "$REPO/packages/database/prisma/migrations_archive/$m" "$REPO/packages/database/prisma/migrations/$m"
      staged+=("$REPO/packages/database/prisma/migrations/$m")
    done
    ( cd "$REPO/packages/database" && DIRECT_URL="$URL" DATABASE_URL="$URL" npx prisma migrate deploy ) || { rm -rf "${staged[@]}"; return 1; }
    rm -rf "${staged[@]}"
  else
    local m f sum
    for m in "${MIGS[@]}"; do
      f="$REPO/packages/database/prisma/migrations_archive/$m/migration.sql"
      psql "$URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$f"
      sum="$(sha256sum "$f" | cut -d' ' -f1)"
      psql "$URL" -X -q -v ON_ERROR_STOP=1 -v name="$m" -v sum="$sum" <<'SQL' >/dev/null
INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
SELECT gen_random_uuid()::text, :'sum', :'name', now(), 1
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = :'name');
SQL
    done
    for m in "${POST_MIGS[@]}"; do
      f="$REPO/packages/database/prisma/migrations/$m/migration.sql"
      psql "$URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$f"
      sum="$(sha256sum "$f" | cut -d' ' -f1)"
      psql "$URL" -X -q -v ON_ERROR_STOP=1 -v name="$m" -v sum="$sum" <<'SQL' >/dev/null
INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
SELECT gen_random_uuid()::text, :'sum', :'name', now(), 1
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = :'name');
SQL
    done
  fi
}

# Step 5. Needs a WRITABLE session; the verifier's is read-only by design. One transaction, always rolled back.
guard_test() {
  psql "$URL" -X -q -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DO $t$
DECLARE
  v_l uuid; v_t uuid; v_prof uuid; v_ver uuid; msg text; n int := 0;
BEGIN
  -- a bare status write is refused (reason unsanctioned_writer, mode enforce)
  SELECT id INTO v_l FROM public.listings WHERE status = 'draft' AND deleted_at IS NULL LIMIT 1;
  IF v_l IS NULL THEN RAISE EXCEPTION 'guard test needs a draft listing'; END IF;
  BEGIN
    UPDATE public.listings SET status = 'pending_review' WHERE id = v_l;
    RAISE EXCEPTION 'GUARD HOLE: a bare UPDATE ... SET status was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg <> 'illegal_transition' THEN RAISE EXCEPTION 'wrong error for a bare write: %', msg; END IF;
    n := n + 1;
  END;
  -- the door refuses an edge that is not in the graph
  BEGIN
    PERFORM public._transition_listing(v_l, 'active');
    RAISE EXCEPTION 'GUARD HOLE: draft -> active was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg <> 'illegal_transition' THEN RAISE EXCEPTION 'wrong error for an illegal edge: %', msg; END IF;
    n := n + 1;
  END;
  -- and accepts the legal ones, all the way to a terminal state, which has no way out
  IF NOT public._transition_listing(v_l, 'pending_review') THEN RAISE EXCEPTION 'draft -> pending_review refused'; END IF;
  IF NOT public._transition_listing(v_l, 'active')         THEN RAISE EXCEPTION 'pending_review -> active refused'; END IF;
  IF NOT public._transition_listing(v_l, 'rented')         THEN RAISE EXCEPTION 'active -> rented refused'; END IF;
  n := n + 3;
  BEGIN
    PERFORM public._transition_listing(v_l, 'active');
    RAISE EXCEPTION 'GUARD HOLE: rented -> active was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg <> 'illegal_transition' THEN RAISE EXCEPTION 'wrong error leaving a terminal state: %', msg; END IF;
    n := n + 1;
  END;
  -- verifications
  SELECT id INTO v_prof FROM public.profiles WHERE role = 'user' AND status = 'active' LIMIT 1;
  INSERT INTO public.verifications (profile_id, kind, status) VALUES (v_prof, 'business_license', 'submitted') RETURNING id INTO v_ver;
  BEGIN
    UPDATE public.verifications SET status = 'approved' WHERE id = v_ver;
    RAISE EXCEPTION 'GUARD HOLE: a bare UPDATE on verifications.status was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg <> 'illegal_transition' THEN RAISE EXCEPTION 'wrong error for a bare verification write: %', msg; END IF;
    n := n + 1;
  END;
  BEGIN
    PERFORM public._transition_verification(v_ver, 'revoked');
    RAISE EXCEPTION 'GUARD HOLE: submitted -> revoked was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg <> 'illegal_transition' THEN RAISE EXCEPTION 'wrong error for an illegal verification edge: %', msg; END IF;
    n := n + 1;
  END;
  IF NOT public._transition_verification(v_ver, 'approved') THEN RAISE EXCEPTION 'submitted -> approved refused'; END IF;
  IF NOT public._transition_verification(v_ver, 'revoked')  THEN RAISE EXCEPTION 'approved -> revoked refused'; END IF;
  n := n + 2;
  -- one submitted and one approved per (profile, kind)
  INSERT INTO public.verifications (profile_id, kind, status) VALUES (v_prof, 'business_license', 'submitted');
  BEGIN
    INSERT INTO public.verifications (profile_id, kind, status) VALUES (v_prof, 'business_license', 'submitted');
    RAISE EXCEPTION 'a second submitted verification of the same kind was accepted';
  EXCEPTION WHEN unique_violation THEN n := n + 1;
  END;
  -- the staff-cannot-list constraint
  BEGIN
    UPDATE public.profiles SET account_type = 'agency' WHERE role = 'admin';
    IF FOUND THEN RAISE EXCEPTION 'a staff account was given an account type'; END IF;
  EXCEPTION WHEN check_violation THEN n := n + 1;
  END;
  RAISE NOTICE 'guard test: % assertions held', n;
END
$t$;
ROLLBACK;
SQL
}

step "0. preconditions"
[[ "$(q "select count(*) from pg_class where relnamespace='public'::regnamespace and relname in ('customers','listing_transactions','offers','staff_assignments')")" == "4" ]] \
  || { echo "error: $DB does not look like the pre-archive v1 schema" >&2; exit 2; }
[[ "$(q "select count(*) from pg_namespace where nspname='archive_v1'")" == "0" ]] \
  || { echo "error: archive_v1 already exists in $DB; rebuild the scratch copy first" >&2; exit 2; }
[[ "$(q "select count(*) from public.profiles")" -gt 0 ]] || { echo "error: $DB has no rows; load the two seed files (see the header)" >&2; exit 2; }
echo "database: $DB on $HOST; $(q "select count(*) from public.listings") listings, $(q "select count(*) from public.profiles") profiles"
"$VERIFY" plan

step "1. pre-migration dump"
docker exec "$CONTAINER" pg_dump -U "$USER_" -d "$DB" -Fc > "$DUMP"
echo "$(du -h "$DUMP" | cut -f1) -> $DUMP"

step "2. snapshots of the source counts"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" snapshot "$SNAP"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" snapshot-core "$CORE_SNAP"

step "3. apply both migrations ($([[ "$USE_PRISMA" == 1 ]] && echo 'prisma migrate deploy' || echo 'psql -1 each'))"
start=$(date +%s.%N); apply; end=$(date +%s.%N)
printf 'applied in %.1fs\n' "$(echo "$end - $start" | bc)"

step "4. verify (S2.2) and verify-core (S2.3)"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify "$SNAP"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify-core "$CORE_SNAP"

step "5. the guards, with the database writable (rolled back)"
guard_test

step "6. restore drill: drop $DB and restore it from the dump"
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='$DB' and pid <> pg_backend_pid()" >/dev/null
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "DROP DATABASE \"$DB\"" -c "CREATE DATABASE \"$DB\""
start=$(date +%s.%N)
# pg_restore exits non-zero on harmless "already exists" noise from extensions the new database inherits from template1;
# the real test is the verification that follows.
docker exec -i "$CONTAINER" pg_restore -U "$USER_" -d "$DB" --no-owner < "$DUMP" 2>"$WORK/restore.err" || true
end=$(date +%s.%N)
printf 'restored in %.1fs; %s line(s) on stderr' "$(echo "$end - $start" | bc)" "$(wc -l < "$WORK/restore.err")"
echo; grep -v '^$' "$WORK/restore.err" | head -5 | sed 's/^/    /' || true
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" restored "$SNAP"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" restored-core "$CORE_SNAP"

step "7. apply all of them again on the restored database, and verify again"
apply
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify "$SNAP"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify-core "$CORE_SNAP"
guard_test

if [[ -n "${V2_REHEARSE_CLEAN_TEMPLATE:-}" ]]; then
  step "8. every migration on an unseeded schema-only copy of $V2_REHEARSE_CLEAN_TEMPLATE (constraints intact)"
  CLEAN="${DB}_clean"
  case "$CLEAN" in *_clean) ;; *) exit 2 ;; esac
  psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$CLEAN\"" -c "CREATE DATABASE \"$CLEAN\" TEMPLATE \"$V2_REHEARSE_CLEAN_TEMPLATE\"" 2>&1 | grep -v NOTICE || true
  CLEAN_URL="${URL%/*}/$CLEAN"
  for m in "${MIGS[@]}"; do
    psql "$CLEAN_URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$REPO/packages/database/prisma/migrations_archive/$m/migration.sql"
  done
  for m in "${POST_MIGS[@]}"; do
    psql "$CLEAN_URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$REPO/packages/database/prisma/migrations/$m/migration.sql"
  done
  echo "applied $(printf '%s ' "${MIGS[@]}" "${POST_MIGS[@]}")to $CLEAN with every v1 constraint in place"
  psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "DROP DATABASE \"$CLEAN\"" >/dev/null
fi

echo
echo "REHEARSAL PASSED on $DB: migrate -> verify -> guards -> rollback from the dump -> verify rollback -> migrate -> verify."
if [[ -n "$KEEP_DUMP" ]]; then echo "pre-migration dump kept at $KEEP_DUMP"; fi
