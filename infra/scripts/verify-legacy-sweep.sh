#!/usr/bin/env bash
#
# Stage 5, Phase 5.4 — the legacy-identifier sweep. Prints every hit of the plan's pattern in source
# (tracked or new files; migrations, generated files and *.md excluded), minus the documented
# exceptions below. Exit 0 and no output = clean.
#
# v2 S2.5 adds a second pass: the retired v2 terms (docs/nov_30/spec/removal-inventory.md §8: advisor,
# commission, payout, showing, requirement, inquiry, partner-app, ...). Part 1 below is the v1 list, unchanged;
# part 2 is at the bottom of the file and has its own exceptions and a ratchet.
#
#   infra/scripts/verify-legacy-sweep.sh            # both parts; exit 1 on any new hit
#   infra/scripts/verify-legacy-sweep.sh --update   # rewrite the part-2 ratchet after you REMOVED hits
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
#   7. (S2.5) Prose and fixtures that only look like the retired terms: "lead with" in a card comment, the
#      `analytics.listing (views, leads)` matrix key, the "lease lead" days setting, and the role-parsing tests that
#      list the retired role names to assert they are no role.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
PATTERN='\blead(s)?\b|LeadStatus|LeadSource|ContactAttempt|contact_attempt|PropertyRequest\b|property_request|call_center_agent|callCenter|call-center|direct_owner|owning_advisor|assigned_advisor|CustomerIdentity|customer_identit|\bcallback(s)?\b|offer_advisor_action|adopt_guest|submit_lead|request_showing|resolve_offer_advisor|status_v2|outcome_v2'
out=$(git ls-files -co --exclude-standard -- packages apps marketplace-app/src infra/postgres/extracted \
 | grep -vE '/migrations/|migrations_archive|node_modules|\.generated\.ts|openapi\.json|\.next/|\.open-next/|\.turbo/|\.md$' \
 | grep -vE '^infra/postgres/extracted/(live-schema|indexes|policies|grants-|rls-tables|accepted-drift|table-rowcounts|triggers)' \
 | xargs grep -nEi "$PATTERN" 2>/dev/null \
 | grep -vE '^(apps/portal/next\.config\.ts|apps/portal/lib/notification-link(\.test)?\.ts|apps/portal/lib/route-rules(\.test)?\.ts|apps/portal/src/app/\[locale\]/admin/legacy/|packages/api/src/legacy-record|packages/api/src/index\.ts)' \
 | grep -vE '^(apps/portal/components/audit/AuditLogTable|apps/portal/components/users/UserDetail)\.tsx' \
 | grep -vE '^packages/database/prisma/schema\.prisma:(200|201|2[0-9][0-9]):' \
 | grep -vE '^[^:]+:[0-9]+:.*(callbacks?\b|callCenter(Phone|WhatsApp|Telegram)|call_center_(phone|working_hours)|contact_attempt_ttl_hours)' \
 | grep -vE '^marketplace-app/src/.*(status_v2|outcome_v2)' \
 | grep -vE '^(apps/portal/lib/sidebar-nav\.test\.ts|marketplace-app/src/(i18n/messages|services/contact|services/find-me)\.test\.ts|apps/api/src/__tests__/registry\.test\.ts|packages/api/src/__tests__/(inquiries\.db|offers|showings\.db|deals\.db|integrity-triggers\.db|partner-offer-keyed\.db)\.test\.ts):' \
 | grep -vE "^infra/postgres/extracted/functions\.sql:.*(source_table = 'leads'|property_request_id|contact_attempt_id|showing_(status|outcome)_v2)" \
 | grep -vE '^infra/postgres/extracted/functions\.sql:[0-9]+:\s+-- `property_request_id`' \
 | grep -vE '^apps/portal/components/marketplace/property-card\.tsx:[0-9]+: \* the property type leading' \
 | grep -vE "^packages/api/src/(core/permissions|__tests__/permissions-doc-parity\.test)\.ts:[0-9]+:.*analytics\.listing \(views, leads\)" \
 | grep -vE '^packages/api/src/system-settings\.ts:[0-9]+: \* cap is left' \
 | grep -vE "^(packages/api/src/__tests__/permissions|packages/auth/src/__tests__/two-factor-policy|packages/core-sdk/src/roles/roles)\.test\.ts:[0-9]+:.*(call_center_agent|'advisor')"
)
status=0
if [ -n "$out" ]; then printf '%s\n' "$out"; status=1; fi


# ---------------------------------------------------------------------------------------------------------
# Part 2 — the v2 retired terms (S2.5).
#
# Must not appear in source outside archive_v1, docs/oct_*, docs/archive/, migrations_archive/ and the
# migration that drops them (none of those are scanned). Scanned: the same source set as part 1, minus the
# hand-run SQL logs (packages/database/sql, prisma/patches, prisma/20*.sql: history in the style of
# migrations_archive) and the extracted files that describe production rather than the code
# (infra/postgres/extracted/{live-schema,indexes,policies,grants-*,rls-tables,accepted-drift,table-rowcounts,
# triggers,storage*,auth-inventory,cron-jobs}), which are regenerated, never edited.
#
# Permanent exceptions (line level): Postgres's own `pg_advisory_*lock` calls (the pattern's `advisor` matches the start of "advisory"; R5.6 re-extracted production, whose functions use them); the `call_center_phone` / `call_center_working_hours` column names and
# the config fields that carry them (released mobile builds read them; P5.6, audit B3); and (S3.2) the word
# "commission" where it is DATA the moderation policy matches against, not a feature: the default flagged-word
# list (`text-policy.ts`, the `flagged_words_en` column default in schema.prisma) and the tests of that check; and (S6.3) the
# sentence "no commission" in the public English copy (D11: the platform takes none, and saying so is the point of the line), and
# the test that pins the public words free of the retired claims, which has to name them.
#
# Everything else that still matches is PENDING, and pinned in infra/scripts/legacy-sweep-pending.txt as
# `<hit count> <path>`. The sweep fails when a file gains hits, when a new file has any, and when a file lost
# some (run with --update, so the list only shrinks on purpose). Who removes them:
#   marketplace-app/**                      the v1 offer, showing and contact screens an installed build still runs:
#                                           removed by the Stage 5 mobile release (viewings, chat, offers on v2).
#   apps/api rpc/, errors.ts, routes/, their tests, packages/api-client, infra/postgres/extracted/functions*:
#                                           the 410-stub compatibility surface of S2.2; goes when the compatibility
#                                           window ends (S2.6 gate: MOBILE_MIN_VERSION_MARKETPLACE raised).
#   packages/api notify-core.ts and the notification plumbing:
#                                           the v1 notification templates, rewritten in Stage 5 (notifications).
#   apps/portal messages/*.json and components: i18n keys kept for the transition release, plus comments.
V2_TERMS='advisor|intake_agent|intakeAgent|subcity_admin|subcityAdmin|city_admin|cityAdmin|city_finance|cityFinance|local_broker|localBroker|call[ _-]?center|PropertyRequirement|property_requirement|requirement_(id|status|listings?)|requirementId|my_requirements?|shortlist|follow_up|followUp|FollowUp|agreement_?code|AgreementCode|commission|payout|\bShowing[A-Z]|showing[_-]|[_-]showing|\bshowings\b|showingId|executor|reservation|\bfomo|partner-app|partnerApp|partner_app|find_me|findMe|find-me|\binquir'
PENDING="infra/scripts/legacy-sweep-pending.txt"
counts=$(git ls-files -co --exclude-standard -- packages apps marketplace-app/src infra/postgres/extracted infra/postgres/ci \
 | grep -vE '/migrations/|migrations_archive|node_modules|\.generated\.ts|openapi\.json|\.next/|\.open-next/|\.turbo/|\.md$|\.tsbuildinfo' \
 | grep -vE '^packages/database/(sql/|prisma/patches/|prisma/20)' \
 | grep -vE '^infra/postgres/extracted/(live-schema|indexes|policies|grants-|rls-tables|accepted-drift|table-rowcounts|triggers|storage|auth-inventory|cron-jobs)' \
 | xargs grep -nEi "$V2_TERMS" 2>/dev/null \
 | grep -vE 'call_center_(phone|working_hours)|callCenter(Phone|WhatsApp|Telegram|WorkingHours)|contact_attempt_ttl' \
 | grep -vE 'pg_(try_)?advisory_(xact_)?(lock|unlock)' \
 | grep -vE '^packages/api/src/modules/listings/(checks/text-policy\.ts|__tests__/checks(-fixtures|\.test)\.ts):' \
 | grep -vE '^packages/database/prisma/schema\.prisma:[0-9]+:.*(flagged_words_en|text-policy lists)' \
 | grep -vE '^apps/portal/messages/en\.json:[0-9]+:.*(no commission|take a commission)' \
 | grep -vE '^packages/api/src/__tests__/help-claims\.test\.ts:' \
 | cut -d: -f1 | sort | uniq -c | awk '{print $1, $2}' | sort -k2)

if [ "${1:-}" = "--update" ]; then
  printf '%s\n' "$counts" > "$PENDING"
  echo "rewrote $PENDING ($(wc -l < "$PENDING") files, $(awk '{s+=$1} END{print s+0}' "$PENDING") hits)"
  exit $status
fi

expected=$(sort -k2 "$PENDING" 2>/dev/null)
if [ "$counts" != "$expected" ]; then
  echo "v2 retired terms: the hit counts differ from $PENDING (< pinned, > now):"
  diff <(printf '%s\n' "$expected") <(printf '%s\n' "$counts") | grep -E '^[<>]'
  echo "A '>' line is a NEW hit: remove it (use the v2 word: viewing, listing report, chat, ...)."
  echo "A '<' line alone means you removed hits: run infra/scripts/verify-legacy-sweep.sh --update."
  status=1
else
  echo "v2 retired terms: no new hits ($(printf '%s\n' "$counts" | grep -c .) files, $(printf '%s\n' "$counts" | awk '{s+=$1} END{print s+0}') pending hits pinned in $PENDING)"
fi
exit $status
