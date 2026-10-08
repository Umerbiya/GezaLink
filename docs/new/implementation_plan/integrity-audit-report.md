# Phase 6.3 — data-integrity audit

Run against `postgres://postgres:***@localhost:55433/gezalink_post5` on 2026-10-08T14:28:54.519Z.
Stage 2 deploy timestamp used: `2026-10-08T13:15:58.448Z`.

Row counts: customers 3, customer_contacts 3, property_requirements 6, offers 3, showing_requests 3, agreements 0, agreement_codes 0, listing_transactions 1, inquiries 28, legacy_record_map 69, legacy_crm_archive 42.

**70/70 checks pass.**


## A zero-row checks

| Check | Expected | Actual | |
|---|---|---|---|
| one person per phone: no phone shared by two customers | 0 | 0 | pass |
| one person per contact (any kind): no (kind,value) shared by two customers | 0 | 0 | pass |
| live requirement without an advisor | 0 | 0 | pass |
| current advisor who is not an active advisor | 0 | 0 | pass |
| offer whose requirement belongs to a different customer | 0 | 0 | pass |
| showing whose requirement belongs to a different customer | 0 | 0 | pass |
| deal whose offer is not accepted / not on the same listing | 0 | 0 | pass |
| fulfilled requirement without a verified deal | 0 | 0 | pass |
| customer deactivated outside an audited workflow | 0 | 0 | pass |
| open offer under a terminal requirement | 0 | 0 | pass |
| open showing under a terminal requirement | 0 | 0 | pass |
| D10: agreement keyed to an offer on a different listing | 0 | 0 | pass |
| D10: agreement without an offer created after the Stage 2 deploy | 0 | 0 | pass |
| D10: bound code whose agreement was not filled by its custodian | 0 | 0 | pass |
| D10: consumed code whose agreement has no deal | 0 | 0 | pass |
| traceability: archived legacy row without a map entry | 0 | 0 | pass |
| legacy audit action written after the Stage 2 deploy | 0 | 0 | pass |
| advisor history: latest event does not match the current advisor | 0 | 0 | pass |

## B constraints

| Check | Expected | Actual | |
|---|---|---|---|
| customer_contacts has a UNIQUE (kind, value) index | 1 | 1 | pass |
| offers has the composite FK (requirement_id, customer_id) | 1 | 1 | pass |
| showing_requests has the composite FK (requirement_id, customer_id) | 1 | 1 | pass |
| offers.customer_id is NOT NULL | NO | NO | pass |
| offers.requirement_id is NOT NULL | NO | NO | pass |
| offers.status is NOT NULL | NO | NO | pass |
| showing_requests.customer_id is NOT NULL | NO | NO | pass |
| showing_requests.requirement_id is NOT NULL | NO | NO | pass |
| agreements.offer_id is NOT NULL | NO | NO | pass |
| property_requirements.ck_req_owner_when_live exists and is validated | true | true | pass |
| showing_requests.ck_showing_scheduled_has_executor exists and is validated | true | true | pass |
| showing_requests.ck_showing_cancel_reason exists and is validated | true | true | pass |
| showing_requests.ck_showing_executed_by exists and is validated | true | true | pass |
| listing_transactions.ck_deal_offer_required exists and is validated | true | true | pass |
| property_requirements has an enabled transition-guard trigger | 1 | 1 | pass |
| offers has an enabled transition-guard trigger | 1 | 1 | pass |
| showing_requests has an enabled transition-guard trigger | 1 | 1 | pass |
| customers has an enabled transition-guard trigger | 1 | 1 | pass |
| dropped table leads does not exist | true | true | pass |
| dropped table contact_attempts does not exist | true | true | pass |
| dropped table property_requests does not exist | true | true | pass |
| dropped table callbacks does not exist | true | true | pass |
| dropped table offer_advisor_actions does not exist | true | true | pass |
| dropped table lead_submission_log does not exist | true | true | pass |
| dropped table customer_contact_points does not exist | true | true | pass |
| dropped table customer_identities does not exist | true | true | pass |
| permanent table legacy_record_map exists | true | true | pass |
| permanent table legacy_crm_archive exists | true | true | pass |
| inserting the same phone for a second customer fails (23505) | 23505 | 23505 | pass |

## C reports

| Check | Expected | Actual | |
|---|---|---|---|
| funnel step "created" | 6 | 6 | pass |
| funnel step "qualified" | 4 | 4 | pass |
| funnel step "active" | 4 | 4 | pass |
| funnel step "showing" | 2 | 2 | pass |
| funnel step "offer" | 0 | 0 | pass |
| funnel step "accepted" | 0 | 0 | pass |
| funnel step "fulfilled" | 0 | 0 | pass |
| funnel stillOpen | 2 | 2 | pass |
| funnel exits (sum) | 3 | 3 | pass |
| funnel is non-increasing step to step | true | true | pass |
| intake: inquiries received | 28 | 28 | pass |
| intake: handled by a person | 5 | 5 | pass |
| intake: closed by the system | 23 | 23 | pass |
| intake: still open | 0 | 0 | pass |
| intake: linked | 5 | 5 | pass |
| intake: unreachable | 0 | 0 | pass |
| intake: spam | 0 | 0 | pass |
| intake: requirements created | 6 | 6 | pass |
| intake: requirements qualified | 4 | 4 | pass |
| intake backlog: open inquiries | 0 | 0 | pass |
| intake backlog: awaiting qualification | 0 | 0 | pass |
| intake backlog: awaiting advisor | 0 | 0 | pass |
| intake: received = handled + system-closed + open | 28 | 28 | pass |
