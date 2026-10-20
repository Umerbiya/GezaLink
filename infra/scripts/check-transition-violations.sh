#!/usr/bin/env bash
# P2.1 gate (docs/oct_19/implementation_plan.md): a status guard may be switched from 'log' to
# 'enforce' only after a clean window. Prints the current mode per entity, the violations in the
# last N days grouped by what/why, and exits 1 when the entity named by ENTITY (default: all
# entities in log mode) has any.
#
#   DATABASE_URL=postgres://...  DAYS=7  infra/scripts/check-transition-violations.sh [entity]
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to a superuser/owner connection}"
DAYS="${DAYS:-7}"
ENTITY="${1:-}"

psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -P pager=off <<SQL
\echo == guard mode
SELECT entity, mode, changed_at FROM workflow_guard_mode ORDER BY entity;
\echo == violations in the last ${DAYS} days
SELECT entity, reason, from_status, to_status, count(*) AS n, max(occurred_at) AS last_seen,
       left(min(query), 80) AS sample_query
  FROM workflow_transition_violations
 WHERE occurred_at > now() - interval '${DAYS} days'
   AND (NULLIF('${ENTITY}', '') IS NULL OR entity = '${ENTITY}')
 GROUP BY 1, 2, 3, 4 ORDER BY n DESC;
SQL

COUNT=$(psql "$DATABASE_URL" -X -At -c "
  SELECT count(*) FROM workflow_transition_violations v
   WHERE v.occurred_at > now() - interval '${DAYS} days'
     AND (NULLIF('${ENTITY}', '') IS NULL OR v.entity = '${ENTITY}')
     AND EXISTS (SELECT 1 FROM workflow_guard_mode m WHERE m.entity = v.entity AND m.mode = 'log')")
if [ "$COUNT" != "0" ]; then
  echo "NOT READY: $COUNT violation(s) from log-mode entities in the last ${DAYS} days" >&2
  exit 1
fi
echo "READY: no log-mode violations in the last ${DAYS} days"
