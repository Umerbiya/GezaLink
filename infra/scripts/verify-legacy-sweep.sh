#!/usr/bin/env bash
#
# Stage 5, Phase 5.4 — the legacy-identifier sweep. Prints every hit of the plan's pattern in source
# (tracked or new files; migrations, generated files and *.md excluded), minus the documented
# exceptions below. Exit 0 and no output = clean.
#
# Exceptions (each one is a deliberate survivor, not an oversight):
#   1. Legacy-URL machinery (Stage 3.1): next.config.ts redirects, notification-link, route-rules,
#      admin/legacy page, legacy-record*.ts, and the barrel line that exports them.
#   2. Deprecated `AuditAction` values (audit_logs is never rewritten) and the places that render or
#      filter them: schema.prisma's enum, AuditLogTable, UserDetail's action labels.
#   3. Mobile compatibility with the shipped 1.1.0 builds: the `status_v2` / `outcome_v2` JSON keys (incl. `showing_*_v2`), the
#      `contact_attempt_id` / `property_request_id` response keys, and the offline-draft `lead_id` alias.
#   4. `system_configuration` columns that name a contact channel, and the company call-center phone
#      config (`callCenterPhone`, `call_center_phone`, `call_center_working_hours`,
#      `contact_attempt_ttl_hours`). These names are PERMANENT, not pending a rename (P5.6, audit B3):
#      released mobile builds read `call_center_phone` from the RPC output. OAuth / React "callback" is not the retired Callback table.
#   5. Tests whose whole point is asserting that a legacy thing is GONE (they have to name it).
#   6. `legacy_record_map` / `legacy_crm_archive` source-table strings in the extracted functions.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
PATTERN='\blead(s)?\b|LeadStatus|LeadSource|ContactAttempt|contact_attempt|PropertyRequest\b|property_request|call_center_agent|callCenter|call-center|direct_owner|owning_advisor|assigned_advisor|CustomerIdentity|customer_identit|\bcallback(s)?\b|offer_advisor_action|adopt_guest|submit_lead|request_showing|resolve_offer_advisor|status_v2|outcome_v2'
out=$(git ls-files -co --exclude-standard -- packages apps marketplace-app/src partner-app/src infra/postgres/extracted \
 | grep -vE '/migrations/|node_modules|\.generated\.ts|openapi\.json|\.next/|\.open-next/|\.turbo/|\.md$' \
 | grep -vE '^infra/postgres/extracted/(live-schema|indexes|policies|grants-|rls-tables|accepted-drift|table-rowcounts|triggers)' \
 | xargs grep -nEi "$PATTERN" 2>/dev/null \
 | grep -vE '^(apps/portal/next\.config\.ts|apps/portal/lib/notification-link(\.test)?\.ts|apps/portal/lib/route-rules(\.test)?\.ts|apps/portal/src/app/\[locale\]/admin/legacy/|packages/api/src/legacy-record|packages/api/src/index\.ts)' \
 | grep -vE '^(apps/portal/components/audit/AuditLogTable|apps/portal/components/users/UserDetail)\.tsx' \
 | grep -vE '^packages/database/prisma/schema\.prisma:(200|201|2[0-9][0-9]):' \
 | grep -vE '^[^:]+:[0-9]+:.*(callbacks?\b|callCenter(Phone|WhatsApp|Telegram)|call_center_(phone|working_hours)|contact_attempt_ttl_hours)' \
 | grep -vE '^(marketplace-app/src|partner-app/src)/.*(status_v2|outcome_v2)|^partner-app/src/lib/(agreement-payload|agreement-draft-store)\.ts' \
 | grep -vE '^(apps/portal/lib/sidebar-nav\.test\.ts|marketplace-app/src/(i18n/messages|services/contact|services/find-me)\.test\.ts|partner-app/src/lib/__tests__/agreement-payload\.test\.ts|apps/api/src/__tests__/registry\.test\.ts|packages/api/src/__tests__/(inquiries\.db|offers|showings\.db|deals\.db|integrity-triggers\.db|partner-offer-keyed\.db)\.test\.ts):' \
 | grep -vE "^infra/postgres/extracted/functions\.sql:.*(source_table = 'leads'|property_request_id|contact_attempt_id|showing_(status|outcome)_v2)" \
 | grep -vE '^infra/postgres/extracted/functions\.sql:[0-9]+:\s+-- `property_request_id`'
)
if [ -n "$out" ]; then printf '%s\n' "$out"; exit 1; fi
