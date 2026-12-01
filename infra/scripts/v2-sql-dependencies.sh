#!/usr/bin/env bash
#
# v2 S2.1 — dependency analysis of the SQL surface that Stage 2 archives.
#
#   V2_DEP_DATABASE_URL=postgres://gezalink:devpassword@localhost:55432/gezalink_s21 \
#     infra/scripts/v2-sql-dependencies.sh [--rehearse] [--check] [--stdout]
#
# For every table whose verdict is `drop` (infra/scripts/v2-sql-verdicts.tsv), it lists what depends on
# it: views, RLS policies, triggers, functions (pg_depend AND a word-boundary search of every function
# body, because pg_depend cannot see inside plpgsql), foreign keys from kept tables, grants, sequences
# and enum types, plus the function call graph, the columns S2.3 drops and the v1-only listing statuses.
# It merges that with the hand-reviewed verdicts (drop / rewrite / keep, a migration phase, a reason)
# and writes the generated part of docs/nov_30/sql_drop_list.md, ending with the ordered DROP plan.
#
#   (no flag)    write the generated block of the drop list; exit 1 if anything is unresolved
#   --check      print the problems and write nothing; exit 1 if there are any
#   --stdout     print the generated block instead of writing the file
#   --rehearse   also run the DROP plan inside BEGIN ... ROLLBACK and report every statement's result

#
# SAFETY. This never runs against production:
#   * the host must be local (localhost, 127.0.0.1, ::1); there is no override;
#   * the database must look like the pre-archive v1 schema (customers and listing_transactions exist);
#   * the whole session is one transaction that always ends in ROLLBACK, and the only things it creates are
#     TEMP tables (read-only mode cannot be used: Postgres refuses CREATE TEMP TABLE in one);
#   * --rehearse's DROP statements run under a savepoint that is rolled back before the final ROLLBACK.
# The root .env is never read: the URL comes only from V2_DEP_DATABASE_URL.
#
# WHICH DATABASE. Not the long-lived replica on :55432/gezalink (stale: see stage_0_status.md, "Dev-replica
# refresh"). Build a current one beside it instead of rebuilding it in place:
#   psql postgres://gezalink:devpassword@localhost:55432/gezalink -c 'CREATE DATABASE gezalink_s21'
#   DEV_DATABASE_URL=postgres://gezalink:devpassword@localhost:55432/gezalink_s21 infra/scripts/build-dev-replica.sh
# (then the two 20261130* migrations; see the S2.1 section of stage_2_status.md for why the script stops early).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SQL="$HERE/v2-sql-dependencies.sql"
VERDICTS="${V2_VERDICTS:-$HERE/v2-sql-verdicts.tsv}"
ROWCOUNTS="$REPO/infra/postgres/extracted/table-rowcounts.txt"
OUT="${V2_DROP_LIST_OUT:-$REPO/docs/nov_30/sql_drop_list.md}"
BEGIN_MARK='<!-- BEGIN GENERATED: infra/scripts/v2-sql-dependencies.sh -->'
END_MARK='<!-- END GENERATED -->'

MODE=write REHEARSE=0
for a in "$@"; do
  case "$a" in
    --rehearse) REHEARSE=1 ;;
    --check)    MODE=check ;;
    --stdout)   MODE=stdout ;;
    -h|--help)  sed -n '2,40p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $a" >&2; exit 2 ;;
  esac
done

URL="${V2_DEP_DATABASE_URL:-}"
if [[ -z "$URL" ]]; then
  echo "error: set V2_DEP_DATABASE_URL to the LOCAL replica (see the header). It never defaults, so it cannot fall through to a .env." >&2
  exit 2
fi

# --- local only ----------------------------------------------------------------------------------
HOST="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@/]*@)?(\[[^]]+\]|[^:/?]+).*#\2#')"
case "$HOST" in
  localhost|127.0.0.1|'[::1]'|::1) ;;
  *) echo "error: host '$HOST' is not local. This script only runs against a local replica, never production." >&2; exit 2 ;;
esac

PSQL=(psql "$URL" -X -q -v ON_ERROR_STOP=1 -v "rehearse=$REHEARSE")

# --- the database must be the pre-archive v1 schema ------------------------------------------------
HAVE="$("${PSQL[@]}" -A -t -c "select count(*) from pg_class where relnamespace='public'::regnamespace and relname in ('customers','listing_transactions','offers','staff_assignments')")"
if [[ "$HAVE" != "4" ]]; then
  echo "error: this database does not look like the pre-archive v1 schema (found $HAVE of 4 marker tables). Nothing to analyse." >&2
  exit 2
fi
if [[ ! -f "$ROWCOUNTS" ]]; then echo "error: $ROWCOUNTS is missing" >&2; exit 2; fi

# --- run ---------------------------------------------------------------------------------------
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
{
  echo "begin;"
  echo "create temp table verdicts (kind text, name text, verdict text, \"when\" text, reason text, ord serial);"
  echo "\\copy verdicts (kind, name, verdict, \"when\", reason) from stdin with (format text, delimiter '|')"
  grep -v '^[[:space:]]*#' "$VERDICTS" | grep -v '^[[:space:]]*$'
  echo '\.'
  echo "create temp table rowcounts (tbl text, rows bigint);"
  echo "\\copy rowcounts from stdin with (format text, delimiter '|')"
  grep -v '^[[:space:]]*$' "$ROWCOUNTS"
  echo '\.'
  cat "$SQL"
  echo "rollback;"
} | "${PSQL[@]}" -f - >"$WORK/body.md" 2>"$WORK/stderr.txt" || {
  echo "error: the analysis failed:" >&2; cat "$WORK/stderr.txt" >&2; exit 1; }

PROBLEMS="$(sed -n 's/^PROBLEMS=//p' "$WORK/stderr.txt" | tail -1)"
PROBLEMS="${PROBLEMS:-0}"
grep -v '^PROBLEMS=' "$WORK/stderr.txt" >&2 || true

if [[ "$MODE" == check ]]; then
  if [[ "$PROBLEMS" != 0 ]]; then
    sed -n '/^## 0\. Unresolved/,/^## 1\. /p' "$WORK/body.md" | sed '$d'
    echo "$PROBLEMS problem(s)." >&2; exit 1
  fi
  echo "ok: every object has a verdict and no keep depends on a drop."; exit 0
fi

if [[ "$MODE" == stdout ]]; then
  cat "$WORK/body.md"
else
  mkdir -p "$(dirname "$OUT")"
  if [[ -f "$OUT" ]] && grep -qF "$BEGIN_MARK" "$OUT" && grep -qF "$END_MARK" "$OUT"; then
    {
      sed "/$(printf '%s' "$BEGIN_MARK" | sed 's#[][\.*^$/]#\\&#g')/q" "$OUT"
      cat "$WORK/body.md"
      sed -n "/$(printf '%s' "$END_MARK" | sed 's#[][\.*^$/]#\\&#g')/,\$p" "$OUT"
    } >"$WORK/new.md"
  else
    {
      echo '# v2 SQL drop list (S2.1)'
      echo
      echo "$BEGIN_MARK"
      cat "$WORK/body.md"
      echo "$END_MARK"
    } >"$WORK/new.md"
  fi
  cp "$WORK/new.md" "$OUT"
  echo "wrote ${OUT#$REPO/} ($(wc -l <"$OUT") lines)" >&2
fi

if [[ "$PROBLEMS" != 0 ]]; then
  echo "$PROBLEMS unresolved problem(s): see section 0 of the drop list." >&2
  exit 1
fi
