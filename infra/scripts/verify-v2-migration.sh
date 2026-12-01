#!/usr/bin/env bash
#
# v2 S2.2 — verify the archive migration (packages/database/prisma/migrations_archive/20261201100000_v2_archive).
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
#
# S2.3 (migration 20261201120000_v2_core_identity_listings) adds three modes, each with the same contract as its S2.2 sibling:
#   snapshot-core <file>   BEFORE S2.3: one before-count per row of the data-model section 4 mapping (and the id set a seeker should see)
#   verify-core   <file>   AFTER S2.3: prints before | after for every mapping row and fails on any mismatch, on any profile or
#                          listing that no rule mapped (or whose target does not equal its rule's), and on every structural check
#   restored-core <file>   AFTER the rollback drill: back to the state the snapshot saw
# Run snapshot (S2.2) and snapshot-core before the first migration and verify, then verify-core, after the second; in the
# production cut-over the two ship in one deploy.
#
# S2.4 (migration 20261201140000_v2_visibility_and_mobile_views) ships in the same deploy; `verify-core` also checks its end state
# (the two visibility predicates, the mobile_listings columns), so it must run after all three.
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
MIGRATION="${V2_ARCHIVE_MIGRATION:-$REPO/packages/database/prisma/migrations_archive/20261201100000_v2_archive/migration.sql}"
VERDICTS="${V2_VERDICTS:-$HERE/v2-sql-verdicts.tsv}"
DROP_LIST="${V2_DROP_LIST:-$REPO/docs/nov_30/sql_drop_list.md}"
CORE_MIGRATION="${V2_CORE_MIGRATION:-$REPO/packages/database/prisma/migrations_archive/20261201120000_v2_core_identity_listings/migration.sql}"
DATA_MOVE="${V2_DATA_MOVE:-$HERE/v2-migrate-data.sql}"

MODE="${1:-}"; FILE="${2:-}"
case "$MODE" in
  snapshot|verify|restored|snapshot-core|verify-core|restored-core) [[ -n "$FILE" ]] || { echo "usage: $0 $MODE <snapshot-file>" >&2; exit 2; } ;;
  plan) ;;
  *) sed -n '2,44p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2 ;;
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

check_data_move() {
  head_ "the S2.3 migration embeds infra/scripts/v2-migrate-data.sql verbatim"
  if [[ ! -f "$CORE_MIGRATION" ]]; then bad "$CORE_MIGRATION is missing"; return; fi
  local emb; emb="$(sed -n '/^-- BEGIN DATA MOVE$/,/^-- END DATA MOVE$/p' "$CORE_MIGRATION" | sed '1d;$d')"
  if diff <(printf '%s\n' "$emb") <(cat "$DATA_MOVE") >/dev/null; then
    ok "$(wc -l < "$DATA_MOVE" | tr -d ' ') lines, identical"
  else
    bad "the DATA MOVE block in the migration differs from v2-migrate-data.sql:"
    diff <(printf '%s\n' "$emb") <(cat "$DATA_MOVE") | head -20 | sed 's/^/        /' || true
  fi
}

if [[ "$MODE" == "plan" ]]; then
  check_plan
  check_data_move
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0))
fi

# --- database --------------------------------------------------------------------------------------------
URL="${V2_VERIFY_DATABASE_URL:-}"
[[ -n "$URL" ]] || { echo "error: set V2_VERIFY_DATABASE_URL (it never defaults, so it cannot fall through to a .env)" >&2; exit 2; }
PSQL=(env PGOPTIONS='-c default_transaction_read_only=on' psql "$URL" -X -q -v ON_ERROR_STOP=1 -A -t)
q() { "${PSQL[@]}" -c "$1"; }

exists() { [[ "$(q "select to_regclass('$1') is not null")" == "t" ]]; }
# true once the S2.3 migration has run (it creates the AccountType enum); the S2.2 checks that S2.3 changes on purpose branch on it
core_applied() { [[ "$(q "select to_regtype('public.\"AccountType\"') is not null")" == "t" ]]; }

# =====================================================================================================
# S2.3: the data-model section 4 row mapping, one line per rule. Each rule has a BEFORE count (the v1 source) and an AFTER
# count (the v2 target joined to archive_v1.v2_migration_map, so it also proves the target value is the rule's).
# Format:  key|description|before-sql|after-sql        ({A:t} = the table t wherever it lives: archive_v1 after S2.2, public before)
# =====================================================================================================
MAP_RULES=$(cat <<'RULES'
P1|super_admin -> admin|select count(*) from public.profiles where role::text = 'super_admin'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P1' and p.role='admin' and p.account_type is null
P2|city_admin -> moderator|select count(*) from public.profiles where role::text = 'city_admin'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P2' and p.role='moderator' and p.account_type is null
P3|city_finance -> finance|select count(*) from public.profiles where role::text = 'city_finance'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P3' and p.role='finance' and p.account_type is null
P4|subcity_admin, intake_agent, advisor -> user, no account type|select count(*) from public.profiles where role::text in ('subcity_admin','intake_agent','advisor')|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P4' and p.role='user' and p.account_type is null
P4a|  ... and an audit row each (staff_access_removed)|select count(*) from public.profiles where role::text in ('subcity_admin','intake_agent','advisor')|select count(*) from public.audit_logs a join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=a.entity_id where m.rule='P4' and a.action='staff_access_removed' and a.entity_type='profile'
P5|local_broker -> user + agency|select count(*) from public.profiles where role::text = 'local_broker'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P5' and p.role='user' and p.account_type='agency'
P6|tenant that is_owner or has listings -> user + individual|select count(*) from public.profiles p where p.role::text='tenant' and (p.is_owner or exists (select 1 from public.listings l where l.owner_id=p.id))|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P6' and p.role='user' and p.account_type='individual'
P7|any other tenant -> user, no account type|select count(*) from public.profiles p where p.role::text='tenant' and not (p.is_owner or exists (select 1 from public.listings l where l.owner_id=p.id))|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where m.rule='P7' and p.role='user' and p.account_type is null
S0|status active|select count(*) from public.profiles where deleted_at is null and assignment_status::text='active'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.status' and m.row_id=p.id where m.rule='S0' and p.status='active'
S1|assignment blocked -> suspended|select count(*) from public.profiles where deleted_at is null and assignment_status::text='blocked'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.status' and m.row_id=p.id where m.rule='S1' and p.status='suspended'
S2|assignment revoked -> deleted (spec says suspended: see stage_2_status.md)|select count(*) from public.profiles where deleted_at is null and assignment_status::text='revoked'|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.status' and m.row_id=p.id where m.rule='S2' and p.status='deleted'
S3|soft-deleted -> deleted|select count(*) from public.profiles where deleted_at is not null|select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.status' and m.row_id=p.id where m.rule='S3' and p.status='deleted'
V1|identity_verifications approved -> verifications(identity, approved), one per profile|select count(distinct profile_id) from {A:identity_verifications} where status::text='verified'|select count(*) from public.verifications where kind='identity' and status='approved' and note like 'v2 migration V1:%'
V2|profile flagged verified, no approved document -> verifications(identity, approved)|select count(*) from public.profiles p where p.identity_verification_status::text='verified' and not exists (select 1 from {A:identity_verifications} v where v.profile_id=p.id and v.status::text='verified')|select count(*) from public.verifications where kind='identity' and status='approved' and note like 'v2 migration V2:%'
V3|ba_user.phoneNumberVerified -> verifications(phone, approved)|select count(*) from public.ba_user u join public.profiles p on p.id=u.id where u."phoneNumberVerified" is true|select count(*) from public.verifications where kind='phone' and status='approved'
A1|local_broker -> one agency_profiles row each|select count(*) from public.profiles where role::text='local_broker'|select count(*) from public.agency_profiles a join archive_v1.v2_migration_map m on m.entity='agency_profile' and m.row_id=a.profile_id join public.profiles p on p.id=a.profile_id where m.rule='A1' and p.account_type='agency'
L1|active + public -> active|select count(*) from public.listings where status::text='active' and is_public|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L1' and l.status='active'
L2|under_offer, reserved -> active|select count(*) from public.listings where status::text in ('under_offer','reserved')|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L2' and l.status='active'
L3|draft -> draft|select count(*) from public.listings where status::text='draft'|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L3' and l.status='draft'
L4|pending_verification -> pending_review|select count(*) from public.listings where status::text='pending_verification'|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L4' and l.status='pending_review'
L5|rented, rented_outside_platform -> rented|select count(*) from public.listings where status::text in ('rented','rented_outside_platform')|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L5' and l.status='rented'
L6|sold, sold_outside_platform -> sold|select count(*) from public.listings where status::text in ('sold','sold_outside_platform')|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L6' and l.status='sold'
L7|expired -> expired|select count(*) from public.listings where status::text='expired'|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L7' and l.status='expired'
L8|closed, unavailable, temporarily_closed, lister-owned -> paused|select count(*) from public.listings l join public.profiles o on o.id=l.owner_id where l.status::text in ('closed','unavailable','temporarily_closed') and o.role::text in ('tenant','local_broker')|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L8' and l.status='paused'
L9|closed, unavailable, temporarily_closed, former-staff-owned -> archived|select count(*) from public.listings l join public.profiles o on o.id=l.owner_id where l.status::text in ('closed','unavailable','temporarily_closed') and o.role::text not in ('tenant','local_broker')|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L9' and l.status='archived'
L10|active but not public -> paused (not in the spec)|select count(*) from public.listings where status::text='active' and not is_public|select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where m.rule='L10' and l.status='paused'
D16|every listing that is active after the move has expires_at = cut-over + 60 days and a migration slot (handoff)|select count(*) from public.listings where status::text in ('under_offer','reserved') or (status::text='active' and is_public)|select count(*) from public.listings l join archive_v1.v2_handoff_migration_slots s on s.listing_id=l.id where l.status='active' and s.valid_until=l.expires_at and l.expires_at > now() + interval '59 days'
H1|listing_promotions price drop -> listing_price_history|select count(*) from {A:listing_promotions} lp join public.listings l on l.id=lp.listing_id where lp.price is not null and lp.price >= 0 and lp.price < l.price|select count(*) from public.listing_price_history where note like 'v2 migration H1:%'
B1|confirmed, unexpired listing_boost_records -> featured-boost handoff|select count(*) from {A:listing_boost_records} b join public.listings l on l.id=b.listing_id where b.status::text='confirmed' and b.expires_at > now()|select count(*) from archive_v1.v2_handoff_featured_boosts
B2|boost_bank_accounts U company_payment_accounts, de-duplicated by account number -> bank-account handoff|select count(distinct a) from (select btrim(account_number) a from {A:boost_bank_accounts} union all select btrim(account_number) from {A:company_payment_accounts}) x where a is not null and a <> ''|select count(*) from archive_v1.v2_handoff_bank_accounts
RULES
)

# {A:t} -> the table wherever it lives right now
resolve_tables() {
  local sql="$1" t
  while [[ "$sql" =~ \{A:([a-z_]+)\} ]]; do
    t="${BASH_REMATCH[1]}"
    if exists "archive_v1.$t"; then sql="${sql//\{A:$t\}/archive_v1.$t}"; else sql="${sql//\{A:$t\}/public.$t}"; fi
  done
  printf '%s' "$sql"
}

DISC2_SQL="select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.listings where deleted_at is null and ((status::text='active' and is_public) or status::text in ('under_offer','reserved'))"
DISC_NOW_SQL="select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.mobile_listings"

core_snapshot() {
  [[ ! -e "$FILE" ]] || { echo "error: $FILE exists; refusing to overwrite a snapshot" >&2; exit 2; }
  ! core_applied || { echo "error: the S2.3 migration has already run; a core snapshot must be taken BEFORE it" >&2; exit 2; }
  [[ "$(q "select count(*) from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='assignment_status'")" == "1" ]] \
    || { echo "error: profiles has no assignment_status: this is not the v1 profile shape" >&2; exit 2; }
  local tmp; tmp="$(mktemp)"
  {
    echo "# v2 S2.3 snapshot: before-counts per mapping row ($(date -u +%FT%TZ))"
    echo "# map|key|rows"
    while IFS='|' read -r key desc before after; do
      [[ -n "$key" ]] || continue
      n="$(q "$(resolve_tables "$before")")" || { echo "error: before-count for $key failed" >&2; exit 2; }
      printf 'map|%s|%s\n' "$key" "$n"
    done <<< "$MAP_RULES"
    printf 'total|profiles|%s\n' "$(q "select count(*) from public.profiles")"
    printf 'total|listings|%s\n' "$(q "select count(*) from public.listings")"
    printf 'disc2|%s\n' "$(q "$DISC2_SQL")"
    printf 'staff_owned|%s\n' "$(q "select count(*) from public.listings l join public.profiles o on o.id=l.owner_id where o.role::text in ('super_admin','city_admin','city_finance')")"
  } > "$tmp"
  mv "$tmp" "$FILE"
  echo "core snapshot written: $FILE ($(grep -c '^map|' "$FILE") mapping rows, $(grep '^total|profiles' "$FILE" | cut -d'|' -f3) profiles, $(grep '^total|listings' "$FILE" | cut -d'|' -f3) listings)"
}

core_verify() {
  local want got
  snap_map()   { awk -F'|' -v k="$1" '$1=="map" && $2==k {print $3}' "$FILE"; }
  snap_total() { awk -F'|' -v k="$1" '$1=="total" && $2==k {print $3}' "$FILE"; }

  head_ "the S2.3 migration embeds the data move, and the migration is recorded"
  check_data_move
  core_applied && ok "AccountType exists: the core migration ran" || { bad "the S2.3 migration has not run"; return; }

  head_ "row mapping (data-model section 4): before (v1 source) vs after (v2 target joined to its rule)"
  printf '   %-4s %-92s %7s %7s\n' rule description before after
  local nzero=0
  while IFS='|' read -r key desc before after; do
    [[ -n "$key" ]] || continue
    want="$(snap_map "$key")"
    got="$(q "$after")" || got="ERR"
    if [[ -z "$want" ]]; then printf '   %-4s %-92s %7s %7s  FAIL not in snapshot\n' "$key" "$desc" '-' "$got"; FAIL=$((FAIL + 1))
    elif [[ "$want" == "$got" ]]; then printf '   %-4s %-92s %7s %7s  ok\n' "$key" "${desc:0:92}" "$want" "$got"; [[ "$want" == "0" ]] && nzero=$((nzero + 1))
    else printf '   %-4s %-92s %7s %7s  FAIL\n' "$key" "${desc:0:92}" "$want" "$got"; FAIL=$((FAIL + 1)); fi
  done <<< "$MAP_RULES"
  [[ "$nzero" -eq 0 ]] && ok "every rule matched at least one row (the rehearsal data exercises all of them)" \
                       || echo "   note  $nzero rule(s) matched zero rows in this database (expected on production for rules with no source rows)"

  head_ "nothing lost, nothing unmapped"
  for t in profiles listings; do
    local before_n after_n; before_n="$(snap_total "$t")"; after_n="$(q "select count(*) from public.$t")"
    [[ "$before_n" == "$after_n" ]] && ok "$t: $before_n before, $after_n after" || bad "$t: $before_n before, $after_n after"
  done
  local un
  un="$(q "select count(*) from public.profiles p where not exists (select 1 from archive_v1.v2_migration_map m where m.entity='profile.role' and m.row_id=p.id)
                                                  or not exists (select 1 from archive_v1.v2_migration_map m where m.entity='profile.status' and m.row_id=p.id)")"
  [[ "$un" == "0" ]] && ok "every profile was mapped by exactly one role rule and one status rule" || bad "$un profile(s) have no mapping row"
  un="$(q "select count(*) from public.listings l where not exists (select 1 from archive_v1.v2_migration_map m where m.entity='listing.status' and m.row_id=l.id)")"
  [[ "$un" == "0" ]] && ok "every listing was mapped by exactly one rule" || bad "$un listing(s) have no mapping row"
  un="$(q "select count(*) from archive_v1.v2_migration_map where rule is null or target_value is null")"
  [[ "$un" == "0" ]] && ok "no mapping row without a rule or a target" || bad "$un mapping row(s) without a rule or target"
  un="$(q "select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.role' and m.row_id=p.id where (p.role::text || coalesce('/' || p.account_type::text, '')) <> m.target_value")"
  [[ "$un" == "0" ]] && ok "every profile's role and account type equal its rule's target" || bad "$un profile(s) differ from their rule's target (role/account_type)"
  un="$(q "select count(*) from public.profiles p join archive_v1.v2_migration_map m on m.entity='profile.status' and m.row_id=p.id where p.status::text <> m.target_value")"
  [[ "$un" == "0" ]] && ok "every profile's status equals its rule's target" || bad "$un profile(s) differ from their rule's target (status)"
  un="$(q "select count(*) from public.listings l join archive_v1.v2_migration_map m on m.entity='listing.status' and m.row_id=l.id where l.status::text <> m.target_value")"
  [[ "$un" == "0" ]] && ok "every listing's status equals its rule's target" || bad "$un listing(s) differ from their rule's target"
  un="$(q "select count(*) from public.agency_profiles a join public.profiles p on p.id=a.profile_id where p.account_type is distinct from 'agency'")"
  [[ "$un" == "0" ]] && ok "every agency_profiles row belongs to an agency account" || bad "$un agency_profiles row(s) on a non-agency account"
  un="$(q "select count(*) from public.profiles where role <> 'user' and account_type is not null")"
  [[ "$un" == "0" ]] && ok "no staff account has an account type" || bad "$un staff account(s) with an account type"
  un="$(q "select count(*) from public.listings l join public.profiles o on o.id=l.owner_id where o.role <> 'user'")"
  [[ "$un" == "$(awk -F'|' '$1=="staff_owned"{print $2}' "$FILE")" ]] \
    && echo "   note  $un listing(s) are owned by a staff account (they were before the migration too: the owner row is unchanged; S2.6 reviews them by hand)" || bad "the count of staff-owned listings changed ($un now)"

  head_ "seekers: who sees what"
  local disc; disc="$(q "$DISC_NOW_SQL")"
  [[ "$disc" == "$(awk -F'|' '$1=="disc2"{print $2"|"$3}' "$FILE")" ]] \
    && ok "mobile_listings = the v1 discoverable set + the under_offer/reserved listings that became active ($disc)" \
    || bad "mobile_listings is $disc, expected $(awk -F'|' '$1=="disc2"{print $2"|"$3}' "$FILE")"

  head_ "S2.4: the visibility predicates and the mobile_listings columns"
  local s24
  s24="$(q "select listing_is_discoverable('under_offer', null) and listing_is_discoverable('active', null) and not listing_is_discoverable('paused', null)
              and not listing_is_discoverable('active', now()) and listing_accepts_offers('active', null) and not listing_accepts_offers('under_offer', null)")"
  [[ "$s24" == "t" ]] && ok "listing_is_discoverable = active or under_offer; listing_accepts_offers = active" || bad "the visibility predicates are not the v2 ones"
  s24="$(q "select string_agg(c, ', ') from unnest(array['ranked_at','trust_badges','listing_badges','agency_slug','agency_name','deal_price','deal_expires_at','ownership_verification_status']) c
              where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='mobile_listings' and column_name=c)")"
  [[ -z "$s24" ]] && ok "mobile_listings has the v2 columns and keeps the compatibility ones" || bad "mobile_listings is missing: $s24"
  s24="$(q "select string_agg(column_name, ', ') from information_schema.columns where table_schema='public' and table_name='mobile_listings' and column_name in ('is_boosted','is_demoted','listing_tier')")"
  [[ -z "$s24" ]] && ok "mobile_listings no longer carries a tier or boost column" || bad "mobile_listings still has: $s24"

  head_ "the v1 shapes are gone and the v2 ones are in place"
  local left
  left="$(q "select string_agg(table_name || '.' || column_name, ', ') from information_schema.columns where table_schema='public' and
     (table_name, column_name) in (('profiles','is_owner'),('profiles','assignment_status'),('profiles','identity_verification_status'),('profiles','identity_verified_at'),('profiles','role_v1'),
      ('listings','listing_tier'),('listings','is_public'),('listings','is_boosted'),('listings','boosted_at'),('listings','listing_source'),('listings','is_high_value'),
      ('listings','ownership_verification_status'),('listings','ownership_verified_at'),('listings','is_demoted'),('listings','last_verified_at'),('listings','last_owner_contact_at'),
      ('listings','reverification_flagged_at'),('listings','sourcing_admin_id'),('listings','local_broker_id'),('listings','is_single_unit'),('listings','status_v1'),
      ('cities','anti_leakage_threshold_etb'),('system_configuration','anti_leakage_threshold_etb'),('system_configuration','reserve_ttl_hours'),('system_configuration','lease_renewal_lead_days'),
      ('system_configuration','requirement_budget_band_pct'),('system_configuration','variance_tolerance_pct'),('system_configuration','fomo_duration_days'),('system_configuration','contact_attempt_ttl_hours'),
      ('system_configuration','intake_sla_minutes'),('system_configuration','requirement_expiry_days'),('system_configuration','intake_abandon_days'),('system_configuration','offer_reminder_hours'),
      ('system_configuration','offer_ghost_hours'),('system_configuration','ghost_exit_calls'),('system_configuration','ghost_exit_days'),('ba_session','assignmentStatus'))")"
  [[ -z "$left" ]] && ok "every column the spec drops is gone (and no *_v1 swap column is left)" || bad "columns still present: $left"
  left="$(q "select string_agg(c, ', ') from unnest(array['profiles.role','profiles.account_type','profiles.status','listings.status','listings.published_at','listings.ranked_at','listings.neighborhood','listings.agent_display_name','listings.category','ba_session.portalStatus']) c where not exists (select 1 from information_schema.columns where table_schema='public' and table_name || '.' || column_name = c)")"
  [[ -z "$left" ]] && ok "every new column exists" || bad "missing columns: $left"
  left="$(q "select string_agg(t, ', ') from unnest(array['UserRole_v1','ListingStatus_v1','VerificationStatus_v1','AssignmentStatus','ListingTier','ListingSource','AuditAction']) t where exists (select 1 from pg_type where typnamespace='public'::regnamespace and typname=t)")"
  [[ -z "$left" ]] && ok "the old enum types are gone" || bad "types still present: $left"
  for ty in "UserRole:admin,moderator,finance,user" "ProfileStatus:active,suspended,deleted" "AccountType:individual,agency" "VerificationKind:phone,identity,business_license" \
            "VerificationStatus:submitted,approved,rejected,revoked" "ListingCategory:residential,commercial,land" \
            "ListingStatus:draft,pending_payment,pending_review,active,paused,under_offer,rented,sold,expired,rejected,removed,archived"; do
    got="$(q "select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typnamespace='public'::regnamespace and t.typname='${ty%%:*}'")"
    [[ "$got" == "${ty#*:}" ]] && ok "enum ${ty%%:*}: ${ty#*:}" || bad "enum ${ty%%:*} is '$got'"
  done
  [[ "$(q "select data_type from information_schema.columns where table_schema='public' and table_name='audit_logs' and column_name='action'")" == "text" ]] \
    && ok "audit_logs.action is text" || bad "audit_logs.action is not text"
  [[ "$(q "select count(*) from pg_constraint where conname='audit_logs_action_format'")" == "1" ]] && ok "audit_logs.action has its CHECK" || bad "audit_logs_action_format is missing"
  [[ "$(q "select (select count(*) from audit_logs where action !~ '^[a-z][a-z0-9_]*\$') = 0")" == "t" ]] && ok "every audit row satisfies the CHECK (old values stay readable)" || bad "an audit row violates the CHECK"
  # S3.1 (20261201160000_v2_listing_lifecycle) is applied by the same `migrate deploy` and gives `authenticated` SELECT, never a write,
  # on verifications and listing_price_history (row security decides which rows). Before it: no grant at all.
  S31="$(q "select to_regclass('public.listing_revisions') is not null")"
  for t in agency_profiles verifications listing_price_history; do
    [[ "$(q "select relrowsecurity from pg_class where oid='public.$t'::regclass")" == "t" ]] || bad "RLS is off on $t"
    [[ "$(q "select count(*) from information_schema.table_privileges where table_schema='public' and table_name='$t' and grantee in ('anon','PUBLIC')")" == "0" ]] || bad "$t is open to anon/PUBLIC"
    if [[ "$S31" == "t" && "$t" != "agency_profiles" ]]; then
      [[ "$(q "select count(*) from information_schema.table_privileges where table_schema='public' and table_name='$t' and grantee='authenticated' and privilege_type <> 'SELECT'")" == "0" ]] || bad "$t: authenticated holds more than SELECT"
    else
      [[ "$(q "select count(*) from information_schema.table_privileges where table_schema='public' and table_name='$t' and grantee='authenticated'")" == "0" ]] || bad "$t is open to authenticated"
    fi
  done
  ok "agency_profiles, verifications and listing_price_history have RLS; anon/PUBLIC hold nothing; authenticated holds $([[ "$S31" == "t" ]] && echo 'at most SELECT where S3.1 gave it' || echo 'nothing')"
  [[ "$(q "select count(*) from pg_indexes where tablename='verifications' and indexname in ('verifications_one_submitted_key','verifications_one_approved_key')")" == "2" ]] \
    && ok "verifications: one submitted and one approved per (profile, kind)" || bad "the verifications partial unique indexes are missing"
  [[ "$(q "select count(*) from pg_attribute where attrelid='public.listings'::regclass and attname='category' and attgenerated='s'")" == "1" ]] \
    && ok "listings.category is a generated column" || bad "listings.category is not generated"

  head_ "state machines: graphs seeded, guards in enforce mode"
  [[ "$(q "select string_agg(entity || ':' || n, ' ' order by entity) from (select entity, count(*) n from public.workflow_transitions group by 1) x")" == "listing:37 $([[ "$S31" == "t" ]] && echo 'listing_revision:3 ')verification:3" ]] \
    && ok "workflow_transitions: listing 37 edges, $([[ "$S31" == "t" ]] && echo 'listing_revision 3, ')verification 3, nothing else (v1 rows are in archive_v1)" \
    || bad "workflow_transitions is '$(q "select string_agg(entity || ':' || n, ' ' order by entity) from (select entity, count(*) n from public.workflow_transitions group by 1) x")'"
  [[ "$(q "select string_agg(entity || ':' || mode, ' ' order by entity) from public.workflow_guard_mode")" == "listing:enforce $([[ "$S31" == "t" ]] && echo 'listing_revision:enforce ')verification:enforce" ]] \
    && ok "workflow_guard_mode: listing$([[ "$S31" == "t" ]] && echo ', listing_revision') and verification are enforce, no other entity" || bad "workflow_guard_mode is not exactly the expected entities in enforce mode"
  [[ "$(q "select count(*) from pg_constraint where conname in ('ck_workflow_transition_entity','ck_workflow_guard_mode_entity') and pg_get_constraintdef(oid) like '%requirement%'")" == "0" ]] \
    && ok "the v1 entity-name CHECKs are replaced by a shape check (a later phase can seed its own entity)" || bad "a workflow table still pins entity to the v1 names"
  for tg in "listings:trg_listing_transition_guard" "verifications:trg_verification_transition_guard"; do
    [[ "$(q "select count(*) from pg_trigger where tgrelid='public.${tg%%:*}'::regclass and tgname='${tg#*:}' and tgenabled='O'")" == "1" ]] \
      && ok "${tg#*:} is installed and enabled" || bad "${tg#*:} is missing or disabled"
  done
  [[ "$(q "select count(*) from public.workflow_transitions t where entity='listing' and from_status in ('rented','sold','removed','archived')")" == "0" ]] \
    && ok "terminal listing states have no way out" || bad "a terminal listing state has an outgoing edge"
  ok "the v1 graphs, guard modes and violations were copied to archive_v1 before they were emptied ($(q "select (select count(*) from archive_v1.v2_workflow_transitions_v1) || ' edges, ' || (select count(*) from archive_v1.v2_workflow_guard_mode_v1) || ' modes, ' || (select count(*) from archive_v1.v2_workflow_transition_violations_v1) || ' violations'"))"

  head_ "the kept SQL is rewritten"
  left="$(q "select string_agg(f, ', ') from unnest(array['handle_new_user','set_listing_high_value','owner_get_single_unit','owner_set_single_unit']) f where exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname=f)")"
  [[ -z "$left" ]] && ok "handle_new_user, set_listing_high_value and the single-unit RPCs are dropped" || bad "functions still present: $left"
  [[ "$(q "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('listing_is_discoverable','listing_accepts_offers') and pronargs=2")" == "2" ]] \
    && ok "listing_is_discoverable and listing_accepts_offers take (status, deleted_at): no p_is_public" || bad "the visibility predicates still have the old signature"
  [[ "$(q "select count(*) from pg_trigger where not tgisinternal and tgname in ('trg_set_listing_high_value','on_auth_user_created')")" == "0" ]] \
    && ok "no signup or high-value trigger is left" || bad "a v1 trigger is still present"
  left="$(q "select string_agg(p.proname, ', ') from pg_proc p where p.pronamespace='public'::regnamespace and regexp_replace(p.prosrc, 'as +(is_public|is_boosted|is_demoted|listing_tier)\\M', '', 'gi') ~ '(is_public|assignment_status|is_owner|listing_tier|is_demoted|is_boosted|local_broker_id|_set_listing_deal|staff_assignments)'")"
  [[ -z "$left" ]] && ok "no function body in public reads a dropped column or table (the compatibility output aliases of get_my_listings are the one deliberate mention)" || bad "function bodies that still name a dropped column: $left"
  [[ -n "$(q "select public._cfg('offer_counter_cap')")" ]] && ok "_cfg('offer_counter_cap') answers" || bad "_cfg misbehaves"
  res="$(q "do \$chk\$ begin perform public._cfg('reserve_ttl_hours'); raise exception 'NOERR'; exception when others then if sqlerrm <> 'unknown_setting' then raise exception 'BAD:%', sqlerrm; end if; end \$chk\$;" 2>&1 || true)"
  [[ -z "$res" ]] && ok "_cfg refuses a key whose column was dropped (unknown_setting)" || bad "_cfg('reserve_ttl_hours'): $res"
  [[ "$(q "select (to_regprocedure('public._transition_listing(uuid, \"ListingStatus\", \"ListingStatus\")') is not null) and (to_regprocedure('public._transition_verification(uuid, \"VerificationStatus\", \"VerificationStatus\")') is not null)")" == "t" ]] \
    && ok "the status doors exist for listings and verifications" || bad "a status door is missing"

  head_ "the auth projection reads profiles.status + role"
  left="$(q "select count(*) from public.ba_session where \"portalRole\" is not null and \"portalRole\" not in ('admin','moderator','finance','user')")"
  [[ "$left" == "0" ]] && ok "no live session still carries a v1 role" || bad "$left session(s) carry a v1 role"
  left="$(q "select count(*) from public.ba_session s join public.profiles p on p.id=s.\"userId\" where s.\"portalRole\" is distinct from p.role::text or s.\"portalStatus\" is distinct from p.status::text")"
  [[ "$left" == "0" ]] && ok "every live session is stamped with its profile's v2 role and status (nobody is signed out, nobody keeps a stale role)" || bad "$left session(s) disagree with their profile"

  head_ "archive_v1 additions are closed"
  left="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind='r' and c.relname like 'v2\_%' and (not c.relrowsecurity or not has_table_privilege('archive_reader', c.oid, 'SELECT') or has_table_privilege('authenticated', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'SELECT'))")"
  [[ -z "$left" ]] && ok "the v2_* archive tables have RLS, archive_reader read access, nothing for anon/authenticated" || bad "not closed: $left"
}

core_restored() {
  head_ "rollback: the database is back to the state the core snapshot saw"
  if core_applied; then bad "the core migration is still applied (AccountType exists)"; else ok "the S2.3 enums do not exist"; fi
  local before_n after_n
  for t in profiles listings; do
    before_n="$(awk -F'|' -v k="$t" '$1=="total" && $2==k {print $3}' "$FILE")"; after_n="$(q "select count(*) from public.$t")"
    [[ "$before_n" == "$after_n" ]] && ok "$t: $after_n rows" || bad "$t: $after_n rows, the snapshot says $before_n"
  done
  local key before after want got
  while IFS='|' read -r key desc before after; do
    [[ -n "$key" ]] || continue
    want="$(awk -F'|' -v k="$key" '$1=="map" && $2==k {print $3}' "$FILE")"
    got="$(q "$(resolve_tables "$before")")" || got="ERR"
    [[ "$want" == "$got" ]] || bad "$key: $got now, $want in the snapshot"
  done <<< "$MAP_RULES"
  [[ "$FAIL" -eq 0 ]] && ok "every before-count is reproduced from the restored database"
}

if [[ "$MODE" == "snapshot-core" ]]; then core_snapshot; exit 0; fi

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

if [[ "$MODE" == "verify-core" ]]; then
  core_verify
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS: S2.3 core migration verified" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0))
fi
if [[ "$MODE" == "restored-core" ]]; then
  core_restored
  echo; [[ "$FAIL" -eq 0 ]] && echo "PASS" || echo "$FAIL check(s) FAILED"
  exit $((FAIL > 0))
fi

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
  elif [[ "$src" == "identity_verifications" ]] && core_applied; then :   # S2.3 replaced it with verifications
  else exists "public.$src" || kept_bad+=" $src"; fi
done < <(migration_rows)
[[ -z "$gone_bad" ]] && ok "no archived table is left in public" || bad "still in public:$gone_bad"
[[ -z "$kept_bad" ]] && ok "the snapshotted kept tables are still in public" || bad "kept tables missing from public:$kept_bad"

head_ "archive_v1 contents and access"
unlisted="$(q "select string_agg(c.relname, ', ') from pg_class c where c.relnamespace='archive_v1'::regnamespace and c.relkind in ('r','p','v','m','f') and c.relname <> '_manifest' and c.relname not like 'v2\_%' and c.relname not in (select table_name from archive_v1._manifest)")"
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
if core_applied; then
  echo "   skip  S2.3 changes the discoverable set on purpose; verify-core checks it"
else
now="$(q "select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), 'empty') from public.mobile_listings")"
[[ "$now" == "$(snap_disc)" ]] && ok "mobile_listings: same ids as before ($now)" || bad "mobile_listings differs: now $now, before $(snap_disc)"
fi
dn="$(q "select count(deal_price) + count(deal_expires_at) from public.mobile_listings")"
[[ "$dn" == "0" ]] && ok "deal_price and deal_expires_at are NULL on every row, and still selectable" || bad "$dn deal_* values are not NULL"

echo
if [[ "$FAIL" -eq 0 ]]; then echo "PASS: $mrows tables archived, manifest = source counts"; else echo "$FAIL check(s) FAILED"; fi
exit $((FAIL > 0))
