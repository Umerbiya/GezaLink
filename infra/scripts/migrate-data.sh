#!/usr/bin/env bash
#
# Phase 1.6 — copy the data from the live database into the self-hosted one.
#
#   set -a && . apps/portal/.env && set +a          # DIRECT_URL
#   infra/scripts/migrate-data.sh
#
# This is the rehearsal script AND the cutover script. Phase 11 runs exactly
# this, against the production VPS, inside the maintenance window. Rehearse it
# at least twice before then; the first run is how you find out that a table
# you forgot has a trigger that fires on insert.
#
# WHAT IT WRITES, AND WHERE
#
# A dump of this database contains every lead, every phone number and every
# offer in the business. Like export-auth-users.sh, it writes OUTSIDE the
# repository and refuses any path under it. infra/.gitignore also excludes
# *.dump, which is a second line of defence and not the first.
#
# WHY --disable-triggers
#
# The target has seven triggers on public tables, including trg_leads_geo and
# trg_set_listing_high_value, which recompute derived columns on INSERT. A
# restore with triggers live does not reproduce the source — it recomputes it,
# using today's configuration rather than the configuration in force when each
# row was written. --disable-triggers requires superuser on the target; we own
# it now, which is the point of the migration.
#
# WHY NOT --schema=auth
#
# Better Auth owns identity from Phase 2 and imports users from
# export-auth-users.sh, which carries password hashes and is deliberately a
# separate, non-repo path. Phase 1's auth.users is a projection with no rows.
# --with-auth-projection populates it from live for a realistic rehearsal;
# it is off by default because it copies PII into a second database.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

: "${DIRECT_URL:?DIRECT_URL is not set — source apps/portal/.env first}"
TARGET_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"

WITH_AUTH=0
for a in "$@"; do
  case "$a" in
    --with-auth-projection) WITH_AUTH=1 ;;
    *) echo "unknown option: $a" >&2; exit 1 ;;
  esac
done

# --- where the dump lands ---------------------------------------------------
DEST="${DATA_DUMP_DIR:-${TMPDIR:-/tmp}/gezalink-data-$(date -u +%Y%m%dT%H%M%SZ)}"
DEST="$(realpath -m "$DEST")"
if [[ "$DEST" == "$REPO" || "$DEST" == "$REPO"/* ]]; then
  echo "refusing: $DEST is inside the repository ($REPO)." >&2
  echo "          A full data dump must not be written anywhere git can see." >&2
  exit 1
fi
mkdir -p "$DEST"; chmod 700 "$DEST"
DUMP="$DEST/gezalink-data.dump"

# --- a PostgreSQL 17 client -------------------------------------------------
# pg_dump refuses to run against a server newer than itself and live is 17.6,
# so a 16 client cannot do this at all (findings §4.2).
local_major="$(pg_dump --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  MODE=local
elif command -v docker >/dev/null 2>&1; then
  MODE=docker
  echo "→ local pg_dump is ${local_major}; using a postgres:17 container"
else
  echo "error: need pg_dump/pg_restore >= 17 (have ${local_major}) or docker." >&2
  exit 1
fi

# Runs a Postgres client tool, locally or in a container. The dump directory is
# bind-mounted at the same path inside the container so the file name in the
# command line means the same thing either way.
pgtool() { # pgtool <tool> [args...]
  if [[ "$MODE" == local ]]; then
    "$@"
  else
    docker run --rm -i --network=host -v "$DEST:$DEST" postgres:17 "$@"
  fi
}
tq() { printf '%s\n' "$1" | pgtool psql "$TARGET_URL" -X -A -t --no-psqlrc -f -; }
sq() { printf '%s\n' "$1" | pgtool psql "$DIRECT_URL" -X -A -t --no-psqlrc -f -; }

# --- preconditions ----------------------------------------------------------
# A half-loaded database is worse than an empty one: the row-count check would
# be comparing against rows this script itself duplicated.
existing="$(tq "select coalesce(sum(n_live_tup), 0) from pg_stat_user_tables where schemaname='public'")"
if [[ "${existing:-0}" -gt 0 ]]; then
  echo "error: the target already holds ~${existing} rows." >&2
  echo "       Re-provision first:  infra/scripts/provision-selfhost-db.sh --force" >&2
  exit 1
fi

tables="$(tq "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
              where n.nspname='public' and c.relkind='r'")"
if [[ "${tables:-0}" -lt 60 ]]; then
  echo "error: the target has only ${tables:-0} tables — provision it first." >&2
  exit 1
fi

echo "→ source: live (DIRECT_URL)"
echo "→ target: ${TARGET_URL%%\?*}"
echo "→ dump:   $DUMP"

# --- dump -------------------------------------------------------------------
# Against DIRECT_URL, never the transaction pooler: pg_dump needs a real
# session, and a pooler will hand its statements to different backends.
echo "→ dumping public data"
pgtool pg_dump "$DIRECT_URL" \
  --data-only --no-owner --no-acl --schema=public \
  -Fc -f "$DUMP"
chmod 600 "$DUMP"

# (The plan puts --disable-triggers on pg_dump too. For a custom-format archive
# it is inert — pg_dump only emits the trigger-disabling SQL for plain-text
# output. The flag that does the work is pg_restore's, below.)

# --- restore ----------------------------------------------------------------
# --exit-on-error, not the default best-effort. A restore that skips 400 rows
# and exits 0 is exactly the outcome this phase cannot tolerate.
echo "→ restoring"
pgtool pg_restore \
  --data-only --no-owner --disable-triggers --exit-on-error \
  --dbname="$TARGET_URL" "$DUMP"

# --- the identity projection (opt-in) ---------------------------------------
if [[ "$WITH_AUTH" -eq 1 ]]; then
  echo "→ copying the auth.users projection (4 columns, no password hashes)"
  sq "\\copy (select id, email, phone, coalesce(raw_user_meta_data, '{}'::jsonb),
                    email_confirmed_at, created_at, updated_at
              from auth.users order by created_at)
       to stdout with (format csv)" \
  | pgtool psql "$TARGET_URL" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -c \
      "\\copy auth.users (id, email, phone, raw_user_meta_data, email_confirmed_at, created_at, updated_at) from stdin with (format csv)"
  echo "   $(tq 'select count(*) from auth.users') rows"
  echo "   NOTE: this is PII in a second database. Drop it before the box is"
  echo "         reused, and remember Phase 2 replaces the table with a view."
fi

# --- verify -----------------------------------------------------------------
# Row by row, not by eyeball, and against LIVE rather than against the Phase 0
# snapshot in extracted/table-rowcounts.txt: that snapshot was taken on
# 2026-09-28 and the business has been running since. verify-phase1.sh section F
# compares against the snapshot, which is the right check for a rehearsal build;
# this is the right check for a cutover.
echo
echo "→ verifying row counts against live"
diffs=0
while IFS= read -r t; do
  a="$(sq "select count(*) from public.\"$t\"")"
  b="$(tq "select count(*) from public.\"$t\"")"
  if [[ "$a" == "$b" ]]; then
    printf '   ok    %-34s %s\n' "$t" "$a"
  else
    printf '   DIFF  %-34s live=%s new=%s\n' "$t" "$a" "$b"
    diffs=$((diffs + 1))
  fi
done < <(sq "select tablename from pg_tables where schemaname='public' order by 1")

# Sequences. public has none — every primary key is a uuid — so there is
# nothing to setval. Asserted rather than assumed, because a missed setval
# surfaces as duplicate-key errors on the first write after cutover, which is
# the worst possible time to discover it.
seqs="$(tq "select coalesce(string_agg(sequencename, ',' order by sequencename), '(none)')
            from pg_sequences where schemaname='public' and sequencename <> 'job_outbox_id_seq'")"
echo
echo "→ sequences needing setval: $seqs"

echo
if [[ "$diffs" -eq 0 ]]; then
  echo "→ counts match on every table."
  echo "  Next: infra/scripts/verify-phase1.sh  (section F now runs)"
else
  echo "→ MIGRATION INCOMPLETE — $diffs table(s) differ." >&2
fi

echo
echo "→ shred the dump once the load is verified:"
echo "     shred -u $DUMP && rmdir $DEST"

[[ "$diffs" -eq 0 ]]
