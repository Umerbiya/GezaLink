#!/usr/bin/env bash
# v2 S0.6: which v1 endpoints do shipped mobile builds still call?
#
# Reads the `endpoint_called` events apps/api logs (apps/api/src/observability/endpoint-usage.ts) and prints
# calls per route per app version over the last N days. A route is safe to delete when no *supported* app
# version appears against it. `unknown` is a build too old to send x-app-version.
#
# Counts are estimates: production samples (ENDPOINT_CALLED_SAMPLE_RATE, default 0.25), and every line is
# weighted by 1/sample_rate. `lines` is the raw number of log lines behind a row, so a row built from 3 lines
# is visibly thin.
#
#   infra/scripts/v1-endpoint-usage.sh [options] [logfile ...]      (.gz is fine; none = stdin)
#   infra/scripts/v1-endpoint-usage.sh --docker api                 (docker compose logs for the api service)
#
#   --days N         window, default 7
#   --kind K         only rpc | contract | direct (the legacy surface is rpc and direct)
#   --app NAME       only calls from marketplace | partner | ...
#   --route-like S   only routes containing S
#   --json           one JSON object per row instead of a table
#   --compose FILE   compose file for --docker, default infra/docker-compose.prod.yml
#
# Exit: 0 on success (including "no events"), 2 on bad usage. An empty result prints a warning on stderr: it
# means either no traffic or that the events are not being logged, and the second is the failure to rule out.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DAYS=7; KIND=""; APP=""; LIKE=""; JSON=0; DOCKER=""; COMPOSE="$REPO/infra/docker-compose.prod.yml"
FILES=()

usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --days) DAYS="${2:?--days needs a number}"; shift 2 ;;
    --kind) KIND="${2:?--kind needs rpc|contract|direct}"; shift 2 ;;
    --app) APP="${2:?--app needs a name}"; shift 2 ;;
    --route-like) LIKE="${2:?--route-like needs a string}"; shift 2 ;;
    --json) JSON=1; shift ;;
    --docker) DOCKER="${2:?--docker needs a service name}"; shift 2 ;;
    --compose) COMPOSE="${2:?--compose needs a file}"; shift 2 ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) FILES+=("$1"); shift ;;
  esac
done

[[ "$DAYS" =~ ^[0-9]+$ && "$DAYS" -gt 0 ]] || { echo "--days must be a positive integer" >&2; exit 2; }
case "$KIND" in ""|rpc|contract|direct) ;; *) echo "--kind must be rpc, contract or direct" >&2; exit 2 ;; esac
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

source_lines() {
  if [[ -n "$DOCKER" ]]; then
    docker compose -f "$COMPOSE" logs --no-log-prefix --since "${DAYS}d" "$DOCKER" 2>&1
  elif [[ ${#FILES[@]} -gt 0 ]]; then
    for f in "${FILES[@]}"; do
      [[ -r "$f" ]] || { echo "cannot read $f" >&2; exit 2; }
      case "$f" in *.gz) gzip -dc "$f" ;; *) cat "$f" ;; esac
    done
  else
    cat
  fi
}

NOW_MS="${USAGE_NOW_MS:-$(( $(date +%s) * 1000 ))}"
SINCE_MS=$(( NOW_MS - DAYS * 86400 * 1000 ))

# Aggregate in jq so a week of logs is never held in memory: only the group table is.
ROWS="$(source_lines | jq -cnR --argjson since "$SINCE_MS" --arg kind "$KIND" --arg app "$APP" --arg like "$LIKE" '
  reduce (inputs | fromjson? | select(type == "object" and .event == "endpoint_called")) as $e ({};
    if ($e.time // 0) < $since
       or ($kind != "" and $e.kind != $kind)
       or ($app != "" and $e.app != $app)
       or ($like != "" and (($e.route // "") | contains($like) | not))
    then .
    else
      (($e.sample_rate // 1) as $r | (if ($r | type) == "number" and $r > 0 then 1 / $r else 1 end)) as $w
      | ([$e.route, $e.kind, ($e.app // "unknown"), ($e.app_version // "unknown")] | join("\u001f")) as $k
      | .[$k] |= ((. // {route: $e.route, kind: $e.kind, app: ($e.app // "unknown"),
                         app_version: ($e.app_version // "unknown"), calls: 0, lines: 0, errors: 0, last_seen: 0})
                  | .calls += $w | .lines += 1
                  | .errors += (if ($e.status // 0) >= 500 then $w else 0 end)
                  | .last_seen = ([.last_seen, ($e.time // 0)] | max))
    end)
  | [.[]] | sort_by(.route, .app, .app_version)
  | .[] | .calls |= (. + 0.5 | floor) | .errors |= (. + 0.5 | floor)
          | .last_seen |= (if . > 0 then (. / 1000 | todate) else "-" end)')"

if [[ -z "$ROWS" ]]; then
  echo "no endpoint_called events in the last ${DAYS} day(s)." >&2
  echo "  either nothing called the api, or the events are not reaching this log source;" >&2
  echo "  check ENDPOINT_CALLED_SAMPLE_RATE is not 0 and that this is the apps/api log stream." >&2
  [[ $JSON -eq 1 ]] || echo "(no rows)"
  exit 0
fi

if [[ $JSON -eq 1 ]]; then
  printf '%s\n' "$ROWS"
  exit 0
fi

{
  printf 'ROUTE\tKIND\tAPP\tVERSION\tCALLS(est)\tLINES\t5XX(est)\tLAST_SEEN\n'
  printf '%s\n' "$ROWS" | jq -r '[.route, .kind, .app, .app_version, .calls, .lines, .errors, .last_seen] | @tsv'
} | column -t -s "$(printf '\t')"

echo
echo "per app version (all routes in the selection):"
{
  printf 'APP\tVERSION\tCALLS(est)\tROUTES\n'
  printf '%s\n' "$ROWS" | jq -rs 'group_by([.app, .app_version])[]
    | [.[0].app, .[0].app_version, (map(.calls) | add), (map(.route) | unique | length)] | @tsv'
} | column -t -s "$(printf '\t')"
