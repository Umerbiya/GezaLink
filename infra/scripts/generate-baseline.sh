#!/usr/bin/env bash
#
# P2.6 (docs/oct_19/implementation_plan.md) — regenerate the Prisma baseline migration from the
# extracted live schema, so a fresh database can be built from the repository.
#
#   infra/scripts/generate-baseline.sh
#
# WHY: the migration history cannot rebuild production (18 tables and 102 functions never had a
# CREATE in any migration; see build-dev-replica.sh). infra/postgres/extracted/live-schema.sql
# is the one complete source, so the baseline is a pg_dump of its `public` schema:
#
#   1. restore live-schema.sql into a scratch database (needs the self-hosted container, or
#      SCRATCH_PSQL / SCRATCH_PGDUMP to point at any PG17 client + superuser URL)
#   2. pg_dump -n public --schema-only --no-owner --no-privileges, minus _prisma_migrations
#      (Prisma creates that itself)
#   3. strip what Prisma's runner cannot execute: \restrict meta-commands, the session-wide
#      search_path reset, and CREATE SCHEMA public (every database already has one)
#   4. append the extracted table/routine grants (they name the three Supabase-compatible roles)
#   4b. regenerate infra/postgres/ci/baseline-reference-data.sql from the replica and append it: the rows
#      the archived migrations seeded (workflow_transitions, workflow_guard_mode, feature_flags). A
#      schema-only dump would lose them, and the guard triggers refuse every status change without them.
#   5. write infra/postgres/ci/roles.sql: the roles and the `auth` shim (auth.uid() etc., lifted
#      verbatim from the same dump) that the baseline needs to exist BEFORE it runs
#
# v2 (S2.5): the extraction is of the v2-migrated replica (`extract-live-sql.sh --replica`), so this baseline is
# the v2 schema. The ACL fixups and the reference data are read from the same replica, which can live in another
# container than the scratch database:
#
#   BASELINE_ACL_CONTAINER=gezalink-dev-postgres BASELINE_ACL_USER=gezalink REPLICA_DB=gezalink_s25 \
#     infra/scripts/generate-baseline.sh
#
# Output:
#   packages/database/prisma/migrations/00000000000000_baseline/migration.sql
#   infra/postgres/ci/roles.sql
#
# PRODUCTION: do NOT run `prisma migrate deploy` against prod before recording the baseline as
# applied (the objects already exist and it would fail):
#   DIRECT_URL=<prod direct url> pnpm --filter @Gezalink/database exec \
#     prisma migrate resolve --applied 00000000000000_baseline
# The root .env DIRECT_URL targets production; set it inline, deliberately.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
EXTRACTED="${EXTRACTED_DIR:-$REPO/infra/postgres/extracted}"   # R4.4: a --out directory of extract-live-sql.sh
CONTAINER="${BASELINE_CONTAINER:-gezalink-selfhost-postgres}"
DB="baseline_src"
OUT_DIR="$REPO/packages/database/prisma/migrations/00000000000000_baseline"
ROLES_OUT="$REPO/infra/postgres/ci/roles.sql"

ACL_CONTAINER="${BASELINE_ACL_CONTAINER:-$CONTAINER}"
ACL_USER="${BASELINE_ACL_USER:-postgres}"
REPLICA_DB="${REPLICA_DB:-gezalink}"
REF_OUT="$REPO/infra/postgres/ci/baseline-reference-data.sql"
acl_psql() { docker exec -i "$ACL_CONTAINER" psql -U "$ACL_USER" -X -q -v ON_ERROR_STOP=1 "$@"; }

psql_c() { docker exec -i "$CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "→ scratch database $DB in $CONTAINER"
psql_c -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
psql_c -d "$DB" -c "DROP SCHEMA public CASCADE"
docker exec -i "$CONTAINER" psql -U postgres -d "$DB" -X -q < "$EXTRACTED/live-schema.sql" >/dev/null

mkdir -p "$OUT_DIR" "$(dirname "$ROLES_OUT")"

echo "→ dumping public"
RAW="$(mktemp)"
docker exec "$CONTAINER" pg_dump -U postgres -d "$DB" -n public --schema-only --no-owner --no-privileges \
  --no-comments -T public._prisma_migrations > "$RAW"

echo "→ function ACL fixups (the REVOKEs the archived migrations ran)"
# live-schema.sql is dumped --no-acl, and extracted/grants-routine.sql lists only positive grants,
# so a function that production revoked from PUBLIC / anon / authenticated (the internal helpers:
# _transition_*, _designated_closer, ...) would come back executable on a fresh database. The
# self-hosted replica carries production's ACLs; copy the REVOKEs for functions that exist in the
# baseline. A function whose proacl is NULL has the default ACL (EXECUTE to PUBLIC): nothing was revoked, so
# it gets no line (v2: the first functions created by a migration without an explicit ACL were mistaken for revoked).
# Needs the replica database ($REPLICA_DB, default gezalink) in $BASELINE_ACL_CONTAINER (default: the scratch container).
ACL_TMP="$(mktemp)"
BASE_SIGS="$(mktemp)"
docker exec "$CONTAINER" psql -U postgres -d "$DB" -X -At -c \
  "select p.oid::regprocedure::text from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' order by 1" > "$BASE_SIGS"
ACL_PY="$(mktemp)"
cat > "$ACL_PY" <<'PY'
import sys
base = {l.strip() for l in open(sys.argv[1]) if l.strip()}
print("-- Function ACL fixups: production's REVOKEs, copied from the self-hosted replica for every")
print("-- function that exists in the baseline. Generated by infra/scripts/generate-baseline.sh.")
for line in sys.stdin:
    sig, no_public, no_anon, no_auth = line.rstrip("\n").split("|")
    if sig not in base:
        continue
    who = [w for w, f in (("PUBLIC", no_public), ("anon", no_anon), ("authenticated", no_auth)) if f == "t"]
    if who:
        print(f"REVOKE ALL ON FUNCTION {sig} FROM {', '.join(who)};")
PY
docker exec "$ACL_CONTAINER" psql -U "$ACL_USER" -d "$REPLICA_DB" -X -At -F'|' -c \
  "select p.oid::regprocedure::text,
          p.proacl is not null and coalesce(p.proacl::text,'') not like '%,=X/%' and coalesce(p.proacl::text,'') not like '{=X/%' as no_public,
          p.proacl is not null and coalesce(p.proacl::text,'') not like '%anon=%' as no_anon,
          p.proacl is not null and coalesce(p.proacl::text,'') not like '%authenticated=%' as no_auth
     from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' order by 1" |
python3 "$ACL_PY" "$BASE_SIGS" > "$ACL_TMP"
rm -f "$ACL_PY"
rm -f "$BASE_SIGS"

echo "→ reference data (from $REPLICA_DB)"
{
  echo "-- Reference data the archived migrations seeded and the schema-only baseline would otherwise lose."
  echo "-- Generated by infra/scripts/generate-baseline.sh from the v2 replica; do not edit."
  echo "-- The feature_flags audit trigger is switched off for the insert: a fresh database has nobody to attribute it to."
  echo
  acl_psql -d "$REPLICA_DB" -At <<'SQL'
select 'INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES' || E'\n'
    || string_agg(format('    (%L, %L, %L)', entity, from_status, to_status), E',\n' order by entity, from_status, to_status) || ';'
  from public.workflow_transitions;
select 'INSERT INTO public.workflow_guard_mode (entity, mode) VALUES' || E'\n'
    || string_agg(format('    (%L, %L)', entity, mode), E',\n' order by entity) || ';'
  from public.workflow_guard_mode;
select 'ALTER TABLE public.feature_flags DISABLE TRIGGER USER;' || E'\n'
    || 'INSERT INTO public.feature_flags (key, enabled, audience, description) VALUES' || E'\n'
    || string_agg(format('    (%L, %L, %L::jsonb, %L)', key, enabled, audience::text, description), E',\n' order by key) || ';' || E'\n'
    || 'ALTER TABLE public.feature_flags ENABLE TRIGGER USER;'
  from public.feature_flags;
SQL
} > "$REF_OUT"

{
  echo "-- Baseline (v2): the schema after the v2 archive, core and visibility migrations, as of"
  echo "-- $(sed -n 's/^extracted_at_utc *= *//p' "$EXTRACTED/EXTRACTION.txt"). Source: infra/postgres/extracted/live-schema.sql, schema public"
  echo "-- ($(sed -n 's/^source *= *//p' "$EXTRACTED/EXTRACTION.txt" | sed 's/\. .*//; s/^$/live database/'))."
  echo "-- Generated by infra/scripts/generate-baseline.sh; do not edit. Migrations dated after it apply on top."
  echo "-- Production never runs this file: S2.6 applies the archived v2 migrations, then records it as applied:"
  echo "--   prisma migrate resolve --applied 00000000000000_baseline"
  echo "-- Requires infra/postgres/ci/roles.sql (roles + the auth shim) to have run first."
  echo
  grep -v '^\\restrict\|^\\unrestrict\|^SELECT pg_catalog.set_config(.search_path.\|^CREATE SCHEMA public;' "$RAW"
  echo
  echo "-- Grants to the Supabase-compatible roles (extracted from production)."
  echo "GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;"
  grep -v '_prisma_migrations' "$EXTRACTED/grants-table.sql"
  cat "$EXTRACTED/grants-routine.sql"
  cat "$EXTRACTED/grants-sequence.sql"
  echo
  cat "$REF_OUT"
  echo
  cat "$ACL_TMP"
} > "$OUT_DIR/migration.sql"
rm -f "$RAW" "$ACL_TMP"

echo "→ roles.sql"
{
  echo "-- P2.6: what the baseline needs to exist before it runs on a fresh database"
  echo "-- (CI, a new environment): the three Supabase-compatible roles and the \`auth\` shim."
  echo "-- Generated by infra/scripts/generate-baseline.sh from the production dump."
  echo
  sed -n '/^DO \$\$/,/^\$\$;/p' "$REPO/infra/postgres/init/00-roles.sql" | sed -n '1,/^\$\$;/p'
  echo
  echo "CREATE SCHEMA IF NOT EXISTS auth;"
  echo "GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;"
  for f in uid jwt role email; do
    docker exec "$CONTAINER" psql -U postgres -d "$DB" -X -At -c "select pg_get_functiondef('auth.${f}()'::regprocedure)"
    echo ";"
  done
  echo "GRANT EXECUTE ON FUNCTION auth.uid(), auth.jwt(), auth.role(), auth.email() TO anon, authenticated, service_role;"
} > "$ROLES_OUT"

psql_c -d postgres -c "DROP DATABASE $DB"
echo "✓ $(wc -l < "$OUT_DIR/migration.sql") lines → ${OUT_DIR#$REPO/}"
echo "✓ ${ROLES_OUT#$REPO/}"
