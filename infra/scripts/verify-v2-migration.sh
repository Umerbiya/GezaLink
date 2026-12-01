#!/usr/bin/env bash
#
# v2 S2.2 — verify the archive migration (packages/database/prisma/migrations/20261201100000_v2_archive).
#
#   V2_VERIFY_DATABASE_URL=postgres://...  infra/scripts/verify-v2-migration.sh snapshot <file>   # BEFORE the migration
#   V2_VERIFY_DATABASE_URL=postgres://...  infra/scripts/verify-v2-migration.sh verify   <file>   # AFTER it
#   V2_VERIFY_DATABASE_URL=postgres://...  infra/scripts/verify-v2-migration.sh restored <file>   # AFTER a rollback (restore drill)
#   infra/scripts/verify-v2-migration.sh plan                                                     # no database: the migration's DROP plan equals the drop list's
#
# `snapshot` records, for every table the migration archives, the live row count (the "source counts"), plus the
# number and an md5 of the ids in mobile_listings (the discoverable set). It must run before the migration: the
# archived tables are gone afterwards.
#
# `verify` then proves, against that file:
#   1. the table set the migration archives equals the S2.1 verdicts (nothing archived by accident, nothing missed);
#   2. archive_v1._manifest has one row per archived table, and each manifest count == the snapshot's source count
#      == the live count(*) of the archive table;
#   3. every archived table is gone from public; every snapshotted (kept) table is still there;
#   4. archive_v1 holds nothing but those tables, no column is an enum, and anon / authenticated / PUBLIC have no
#      privilege on it while archive_reader has SELECT on all of it;
#   5. the 22 compatibility RPCs raise gone_upgrade_required when called (get_public_offer_counts returns no rows),
#      get_broker_status still answers, and the functions and types the DROP plan removes are gone;
#   6. the set of discoverable listings (mobile_listings) is exactly what it was, and its deal_* columns are NULL.
# Later phases extend this file with the S2.3 row-mapping checks.
#
# `restored` is the rollback check after the restore drill: every source table is back with the snapshot's count,
# archive_v1 does not exist, and the discoverable set is unchanged.
#
# READ ONLY. The session is `default_transaction_read_only`, so this can be pointed at production in S2.6 (it is
# the production verify step). The URL comes only from V2_VERIFY_DATABASE_URL, never from a .env.
#
# Exit status: 0 = every check passed; 1 = at least one failed; 2 = bad usage.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
MIGRATION="${V2_ARCHIVE_MIGRATION:-$REPO/packages/database/prisma/migrations/20261201100000_v2_archive/migration.sql}"
VERDICTS="${V2_VERDICTS:-$HERE/v2-sql-verdicts.tsv}"
DROP_LIST="${V2_DROP_LIST:-$REPO/docs/nov_30/sql_drop_list.md}"

MODE="${1:-}"; FILE="${2:-}"
case "$MODE" in
  snapshot|verify|restored) [[ -n "$FILE" ]] || { echo "usage: $0 $MODE <snapshot-file>" >&2; exit 2; } ;;
  plan) ;;
  *) sed -n '2,36p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

FAIL=0
ok()   { printf '   ok    %s\n' "$*"; }
bad()  { printf '   FAIL  %s\n' "$*"; FAIL=$((FAIL + 1)); }
head_() { printf '\n== %s\n' "$*"; }

# --- the migration's own lists (the single source of truth) ------------------------------------------------
# lines of the form    ('source', 'target', 'kind')
migration_rows() { sed -n "s/^ *('\([a-z_]*\)', '\([a-z_0-9]*\)', '\(archived\|snapshot\)'),\{0,1\}\$/\1|\2|\3/p" "$MIGRATION"; }
migration_plan() { sed -n '/^-- BEGIN DROP PLAN$/,/^-- END DROP PLAN$/p' "$MIGRATION" | sed '1d;$d'; }
drop_list_plan() {
  awk '/^## 11\./{f=1} f&&/^```sql/{g=1;next} g&&/^```/{exit} g' "$DROP_LIST" \
    | sed '1{/^BEGIN;$/d}' | sed '${/^COMMIT;$/d}' | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}'
}
stub_names() { awk -F'|' '$1=="fn" && $3=="rewrite" && $4=="S2.2" && $5 ~ /compat window/ {print $2}' "$VERDICTS" | sort; }

[[ -f "$MIGRATION" ]] || { echo "error: $MIGRATION is missing" >&2; exit 2; }
[[ -n "$(migration_rows)" ]] || { echo "error: could not read the table list out of $MIGRATION" >&2; exit 2; }

# --- plan: no database -----------------------------------------------------------------------------------
check_plan() {
  head_ "the migration's DROP plan equals docs/nov_30/sql_drop_list.md section 11"
  if diff -B <(migration_plan) <(drop_list_plan) >/dev/null; then
    ok "$(migration_plan | grep -c '^-- step') plan statements, identical"
  else
    bad "the DROP PLAN block in the migration differs from the drop list (regenerate one from the other):"
    diff -B <(migration_plan) <(drop_list_plan) | head -20 | sed 's/^/        /' || true
  fi

  head_ "the tables the migration archives equal the S2.1 verdicts"
  local from_mig from_verdicts
  from_mig="$(migration_rows | awk -F'|' '$3=="archived"{print $1}' | sort)"
  from_verdicts="$(awk -F'|' '$1=="table" && $3=="drop" && $4=="S2.2"{print $2}' "$VERDICTS" | sort)"
  if [[ "$from_mig" == "$from_verdicts" ]]; then
    ok "$(printf '%s\n' "$from_mig" | wc -l | tr -d ' ') archived tables, same set as the verdicts"
  else
    bad "archived set differs from the verdicts:"
    diff <(printf '%s\n' "$from_mig") <(printf '%s\n' "$from_verdicts") | sed 's/^/        /' || true
  fi
}

if [[ "$MODE" == "plan" ]]; then
  check_plan
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0))
fi

# --- database --------------------------------------------------------------------------------------------
URL="${V2_VERIFY_DATABASE_URL:-}"
[[ -n "$URL" ]] || { echo "error: set V2_VERIFY_DATABASE_URL (it never defaults, so it cannot fall through to a .env)" >&2; exit 2; }
PSQL=(env PGOPTIONS='-c default_transaction_read_only=on' psql "$URL" -X -q -v ON_ERROR_STOP=1 -A -t)
q() { "${PSQL[@]}" -c "$1"; }

if [[ "$MODE" == "snapshot" ]]; then
  [[ ! -e "$FILE" ]] || { echo "error: $FILE exists; refusing to overwrite a snapshot" >&2; exit 2; }
  [[ "$(q "select to_regclass('archive_v1._manifest') is not null")" == "f" ]] \
    || { echo "error: archive_v1 already exists; a snapshot must be taken BEFORE the migration" >&2; exit 2; }
  tmp="$(mktemp)"
  {
    echo "# v2 archive snapshot: source row counts before the migration ($(date -u +%FT%TZ))"
    echo "# table|rows"
    while IFS='|' read -r src _ _; do
      n="$(q "select count(*) from public.\"$src\"")" || { echo "error: cannot count public.$src" >&2; exit 2; }
      printf 'count|%s|%s\n' "$src" "$n"
    done < <(migration_rows)
    printf 'discoverable|%s\n' "$(q "select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.mobile_listings")"
  } > "$tmp"
  mv "$tmp" "$FILE"
  echo "snapshot written: $FILE ($(grep -c '^count|' "$FILE") tables, discoverable $(grep '^discoverable|' "$FILE" | cut -d'|' -f2) listings)"
  exit 0
fi

[[ -f "$FILE" ]] || { echo "error: snapshot file $FILE not found; run '$0 snapshot' before the migration" >&2; exit 2; }
snap_count() { awk -F'|' -v t="$1" '$1=="count" && $2==t {print $3}' "$FILE"; }
snap_disc()  { awk -F'|' '$1=="discoverable" {print $2"|"$3}' "$FILE"; }
exists() { [[ "$(q "select to_regclass('$1') is not null")" == "t" ]]; }

if [[ "$MODE" == "restored" ]]; then
  head_ "rollback: the database is back to the snapshot"
  if exists archive_v1._manifest || [[ "$(q "select count(*) from pg_namespace where nspname='archive_v1'")" != "0" ]]; then bad "archive_v1 still exists"; else ok "archive_v1 does not exist"; fi
  while IFS='|' read -r src _ _; do
    want="$(snap_count "$src")"
    got="$(q "select count(*) from public.\"$src\"" 2>&1 || true)"
    if [[ "$got" == "$want" ]]; then :; else bad "public.$src has $got rows, the snapshot says $want"; fi
  done < <(migration_rows)
  [[ "$FAIL" -eq 0 ]] && ok "all $(migration_rows | wc -l | tr -d ' ') source tables back with their snapshot counts"
  now="$(q "select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.mobile_listings")"
  [[ "$now" == "$(snap_disc)" ]] && ok "the discoverable set is unchanged ($now)" || bad "the discoverable set differs: now $now, snapshot $(snap_disc)"
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0))
fi

# ===== verify =====
check_plan

head_ "archive_v1 exists and the manifest equals the source counts"
if ! exists archive_v1._manifest; then
  bad "archive_v1._manifest does not exist: has the migration run?"
  echo; echo "$FAIL check(s) FAILED"; exit 1
fi
mrows=0
while IFS='|' read -r src dst kind; do
  mrows=$((mrows + 1))
  want="$(snap_count "$src")"
  man="$(q "select \"rows\" from archive_v1._manifest where table_name='$dst' and source_table='$src' and kind='$kind'")"
  if ! exists "archive_v1.$dst"; then bad "archive_v1.$dst is missing"; continue; fi
  live="$(q "select count(*) from archive_v1.\"$dst\"")"
  if [[ -z "$want" ]]; then bad "$src: not in the snapshot file"
  elif [[ "$man" != "$want" ]]; then bad "$src: manifest says '${man:-<no row>}', the source had $want"
  elif [[ "$live" != "$want" ]]; then bad "$src: archive_v1.$dst holds $live rows, the source had $want"
  fi
done < <(migration_rows)
[[ "$FAIL" -eq 0 ]] && ok "$mrows tables: manifest = snapshot source count = live archive count, for every one"
extra="$(q "select string_agg(table_name, ', ') from archive_v1._manifest")"
nman="$(q "select count(*) from archive_v1._manifest")"
[[ "$nman" == "$mrows" ]] && ok "the manifest has exactly $nman rows" || bad "the manifest has $nman rows, the migration archives $mrows"

head_ "what moved out of public and what stayed"
gone_bad=""; kept_bad=""
while IFS='|' read -r src _ kind; do
  if [[ "$kind" == "archived" ]]; then exists "public.$src" && gone_bad+=" $src"
  else exists "public.$src" || kept_bad+=" $src"; fi
done < <(migration_rows)
[[ -z "$gone_bad" ]] && ok "no archived table is left in public" || bad "still in public:$gone_bad"
[[ -z "$kept_bad" ]] && ok "the snapshotted kept tables are still in public" || bad "kept tables missing from public:$kept_bad"

head_ "archive_v1 contents and access"
unlisted="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind in ('r','p','v','m','f') and c.relname <> '_manifest' and c.relname not in (select table_name from archive_v1._manifest)")"
[[ -z "$unlisted" ]] && ok "archive_v1 holds nothing the manifest does not list" || bad "unlisted relations in archive_v1: $unlisted"
enums="$(q "select string_agg(c.relname || '.' || a.attname, ', ') from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_type t on t.oid=a.atttypid left join pg_type e on e.oid=t.typelem and t.typcategory='A' where c.relnamespace='archive_v1'::regnamespace and c.relkind='r' and a.attnum>0 and not a.attisdropped and (t.typtype='e' or e.typtype='e')")"
[[ -z "$enums" ]] && ok "no archive column is an enum (the archive outlives the types)" || bad "enum columns in archive_v1: $enums"
open="$(q "select string_agg(distinct grantee || ':' || table_name, ', ') from information_schema.table_privileges where table_schema='archive_v1' and grantee in ('anon','authenticated','PUBLIC')")"
[[ -z "$open" ]] && ok "anon, authenticated and PUBLIC hold no table privilege in archive_v1" || bad "open to: $open"
for r in anon authenticated; do
  [[ "$(q "select has_schema_privilege('$r', 'archive_v1', 'USAGE')")" == "f" ]] && ok "$r has no USAGE on the schema" || bad "$r has USAGE on archive_v1"
done
nosel="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind='r' and not has_table_privilege('archive_reader', c.oid, 'SELECT')")"
[[ -z "$nosel" ]] && ok "archive_reader can SELECT every archive table" || bad "archive_reader cannot read: $nosel"
rw="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind='r' and (has_table_privilege('archive_reader', c.oid, 'INSERT') or has_table_privilege('archive_reader', c.oid, 'UPDATE') or has_table_privilege('archive_reader', c.oid, 'DELETE'))")"
[[ -z "$rw" ]] && ok "archive_reader is read-only" || bad "archive_reader can write: $rw"
norls="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind='r' and not c.relrowsecurity")"
[[ -z "$norls" ]] && ok "RLS is on for every archive table" || bad "RLS is off for: $norls"

head_ "the compatibility RPCs"
stubs="$(stub_names)"
nstub="$(printf '%s\n' "$stubs" | wc -l | tr -d ' ')"
[[ "$nstub" == "22" ]] && ok "22 stubs in the verdicts" || bad "the verdicts list $nstub stubs, expected 22"
# Call every stub with NULL arguments, inside the read-only session: it must raise gone_upgrade_required, except
# get_public_offer_counts, which must answer with no rows.
res="$(q "
do \$chk\$
declare r record; msg text; n int; bad text := '';
begin
  for r in select p.oid, p.proname, array_to_string(array(select 'NULL::' || format_type(t, null) from unnest(string_to_array(p.proargtypes::text, ' ')::oid[]) t), ',') as args
           from pg_proc p where p.pronamespace='public'::regnamespace and p.proname = any(string_to_array('$(printf '%s' "$stubs" | paste -sd, -)', ','))
  loop
    msg := null;
    begin
      if r.proname = 'get_public_offer_counts' then
        execute format('select count(*) from public.%I(%s)', r.proname, r.args) into n;
        if n <> 0 then bad := bad || ' ' || r.proname || '(rows)'; end if;
        continue;
      end if;
      execute format('select public.%I(%s)', r.proname, r.args);
      bad := bad || ' ' || r.proname || '(no error)';
    exception when others then
      get stacked diagnostics msg = message_text;
      if msg is distinct from 'gone_upgrade_required' then bad := bad || ' ' || r.proname || '(' || msg || ')'; end if;
    end;
  end loop;
  if bad <> '' then raise exception 'BAD:%', bad; end if;
end \$chk\$;" 2>&1 || true)"
if [[ -z "$res" ]]; then ok "all 22 raise gone_upgrade_required (get_public_offer_counts returns no rows)"; else bad "stub check: $res"; fi
bs="$(q "select (public.get_broker_status()::jsonb)->>'application_status' is null")"
[[ "$bs" == "t" ]] && ok "get_broker_status still answers, with a null application_status" || bad "get_broker_status misbehaves"

head_ "what the DROP plan removed"
left=""
while read -r fn; do
  [[ -n "$fn" ]] || continue
  [[ "$(q "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='$fn'")" == "0" ]] || left+=" $fn"
done < <(migration_plan | sed -n 's/^ *\(DROP FUNCTION \)\{0,1\} *public\.\([a-z_0-9]*\)(.*$/\2/p')
[[ -z "$left" ]] && ok "every function in the plan is gone" || bad "functions still present:$left"
ltypes=""
while read -r ty; do
  [[ -n "$ty" ]] || continue
  [[ "$(q "select count(*) from pg_type where typnamespace='public'::regnamespace and typname='$ty'")" == "0" ]] || ltypes+=" $ty"
done < <(migration_plan | awk '/^DROP TYPE/{f=1} f' | sed -n 's/^ *\(DROP TYPE \)\{0,1\} *public\."\([A-Za-z]*\)".*$/\2/p')
[[ -z "$ltypes" ]] && ok "every enum type in the plan is gone" || bad "types still present:$ltypes"
trg="$(q "select string_agg(c.relname || '.' || t.tgname, ', ') from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal and t.tgname in ('trg_listing_deal_below_price','trg_listing_unavailable_cascade','trg_profile_staff_assignment')")"
[[ -z "$trg" ]] && ok "the three triggers on kept tables are gone (a UPDATE on profiles no longer touches staff_assignments)" || bad "triggers still present: $trg"

head_ "seekers still see the same listings"
now="$(q "select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.mobile_listings")"
[[ "$now" == "$(snap_disc)" ]] && ok "mobile_listings: same ids as before ($now)" || bad "mobile_listings differs: now $now, before $(snap_disc)"
dn="$(q "select count(deal_price) + count(deal_expires_at) from public.mobile_listings")"
[[ "$dn" == "0" ]] && ok "deal_price and deal_expires_at are NULL on every row, and still selectable" || bad "$dn deal_* values are not NULL"

echo
if [[ "$FAIL" -eq 0 ]]; then echo "PASS: $mrows tables archived, manifest = source counts"; else echo "$FAIL check(s) FAILED"; fi
exit $((FAIL > 0))
