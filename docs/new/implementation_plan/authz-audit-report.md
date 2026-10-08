# Phase 6.2 authorization audit

Run against `postgres://gezalink_app:***@localhost:55433/gezalink_post5g_t`.

**138/140 checks passed, 2 failed.**

## A. Permission matrix (every action x principal)

Cell = `related/unrelated`: `A` allowed, `·` denied. Related = the principal holds every tie that could grant (scope, ownership, assignment); unrelated = no tie at all. Relational personas hold only their own tie.

| action | super_admin | city_admin | city_finance | subcity_admin | intake_agent | advisor | local_broker | tenant | customer (own) | property side | executor (assigned) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| customer.read | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| customer.create | A/A | ·/· | ·/· | ·/· | A/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· |
| customer.find | A/A | ·/· | ·/· | ·/· | A/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· |
| customer.update | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| customer.set_status | A/A | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| customer.merge | A/A | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| inquiry.handle | A/A | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.create | A/A | ·/· | ·/· | ·/· | A/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.update_criteria | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.qualify | A/A | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.activate | A/A | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.assign | A/A | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.reassign | A/A | A/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.pause | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.resume | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.cancel | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| requirement.fulfill | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.expire | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.merge | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.move_listing | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| shortlist.write | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| activity.log | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| follow_up.schedule | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| follow_up.complete | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| showing.book | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| showing.assign_executor | A/A | A/· | ·/· | A/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| showing.be_executor | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.reschedule | A/A | A/· | ·/· | A/· | A/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.cancel | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| showing.start | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.verify_otp | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.complete | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.no_show | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.outcome | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| calendar.manage_own | ·/· | A/· | ·/· | A/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· |
| showing.flag_bypass | A/A | A/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| offer.draft | ·/· | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| offer.confirm_draft | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| offer.submit | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| offer.customer_side_respond | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· |
| offer.property_side_respond | A/A | A/· | A/· | A/· | A/· | ·/· | A/· | A/· | ·/· | A/· | ·/· |
| offer.report_fall_through | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· |
| offer.outreach_log | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| offer.nudge | A/A | ·/· | ·/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| offer.ghost_call | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| offer.resolve_off_platform | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| lister_task.resolve | A/A | ·/· | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| reservation.extend | A/A | ·/· | ·/· | A/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| reservation_conflict.resolve | A/A | A/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| agreement.create | ·/· | A/· | A/· | A/· | ·/· | A/· | A/· | A/· | ·/· | ·/· | ·/· |
| agreement.tenant_signed | ·/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· | ·/· |
| agreement.edit | ·/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· | ·/· |
| agreement.owner_signed | ·/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· | ·/· |
| agreement.photo | ·/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· | ·/· | ·/· |
| agreement_code.hold | ·/· | A/A | ·/· | A/A | ·/· | A/A | A/A | ·/· | ·/· | ·/· | ·/· |
| agreement_code.issue | A/A | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| agreement_code.allocate | A/A | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| agreement_code.void | A/A | A/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| deal.close | A/A | A/· | ·/· | A/· | ·/· | ·/· | A/· | ·/· | ·/· | ·/· | ·/· |
| deal.verify | A/A | ·/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| deal.reject | A/A | ·/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| deal.finance | A/A | ·/· | A/A | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· | ·/· |
| requirement.read | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· |
| offer.read | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· |
| showing.read | A/A | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | A/· | ·/· |

## Checks

| section | check | expected | actual | |
| --- | --- | --- | --- | --- |
| A | revoked actor is allowed nothing (all actions, all personas) | 0 | 0 | PASS |
| A | blocked actor is allowed no write action | 0 | 0 | PASS |
| A/D6 | showing.start: assigned advisor | allow | allow | PASS |
| A/D6 | showing.start: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.start: assigned local_broker | allow | allow | PASS |
| A/D6 | showing.start: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.start: assigned subcity_admin | allow | allow | PASS |
| A/D6 | showing.start: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.start: assigned city_admin | allow | allow | PASS |
| A/D6 | showing.start: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.start: super_admin, not assigned | deny | deny | PASS |
| A/D6 | showing.verify_otp: assigned advisor | allow | allow | PASS |
| A/D6 | showing.verify_otp: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.verify_otp: assigned local_broker | allow | allow | PASS |
| A/D6 | showing.verify_otp: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.verify_otp: assigned subcity_admin | allow | allow | PASS |
| A/D6 | showing.verify_otp: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.verify_otp: assigned city_admin | allow | allow | PASS |
| A/D6 | showing.verify_otp: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.verify_otp: super_admin, not assigned | deny | deny | PASS |
| A/D6 | showing.complete: assigned advisor | allow | allow | PASS |
| A/D6 | showing.complete: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.complete: assigned local_broker | allow | allow | PASS |
| A/D6 | showing.complete: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.complete: assigned subcity_admin | allow | allow | PASS |
| A/D6 | showing.complete: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.complete: assigned city_admin | allow | allow | PASS |
| A/D6 | showing.complete: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.complete: super_admin, not assigned | deny | deny | PASS |
| A/D6 | showing.no_show: assigned advisor | allow | allow | PASS |
| A/D6 | showing.no_show: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.no_show: assigned local_broker | allow | allow | PASS |
| A/D6 | showing.no_show: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.no_show: assigned subcity_admin | allow | allow | PASS |
| A/D6 | showing.no_show: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.no_show: assigned city_admin | allow | allow | PASS |
| A/D6 | showing.no_show: same role, not assigned | deny | deny | PASS |
| A/D6 | showing.no_show: super_admin, not assigned | deny | deny | PASS |
| A/D10 | deal.close: designated closer (premium broker) | allow | allow | PASS |
| A/D10 | deal.close: advisor even when named closer | deny | deny | PASS |
| A/D10 | F2 deal.close: super_admin, not the closer (stage-6 6b says only the designated closer; the matrix says ✓ support) | deny | allow | **FAIL** |
| A/D10 | deal.close: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.create: capturer (requirement advisor) | allow | allow | PASS |
| A/D10 | agreement.create: unrelated advisor | deny | deny | PASS |
| A/D10 | agreement.create: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.create: unrelated subcity_admin | deny | deny | PASS |
| A/D10 | agreement.create: intake_agent | deny | deny | PASS |
| A/D10 | agreement.create: super_admin, not a capturer | deny | deny | PASS |
| A/D10 | agreement.edit: capturer (requirement advisor) | allow | allow | PASS |
| A/D10 | agreement.edit: unrelated advisor | deny | deny | PASS |
| A/D10 | agreement.edit: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.edit: unrelated subcity_admin | deny | deny | PASS |
| A/D10 | agreement.edit: intake_agent | deny | deny | PASS |
| A/D10 | agreement.edit: super_admin, not a capturer | deny | deny | PASS |
| A/D10 | agreement.tenant_signed: capturer (requirement advisor) | allow | allow | PASS |
| A/D10 | agreement.tenant_signed: unrelated advisor | deny | deny | PASS |
| A/D10 | agreement.tenant_signed: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.tenant_signed: unrelated subcity_admin | deny | deny | PASS |
| A/D10 | agreement.tenant_signed: intake_agent | deny | deny | PASS |
| A/D10 | agreement.tenant_signed: super_admin, not a capturer | deny | deny | PASS |
| A/D10 | agreement.owner_signed: capturer (requirement advisor) | allow | allow | PASS |
| A/D10 | agreement.owner_signed: unrelated advisor | deny | deny | PASS |
| A/D10 | agreement.owner_signed: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.owner_signed: unrelated subcity_admin | deny | deny | PASS |
| A/D10 | agreement.owner_signed: intake_agent | deny | deny | PASS |
| A/D10 | agreement.owner_signed: super_admin, not a capturer | deny | deny | PASS |
| A/D10 | agreement.photo: capturer (requirement advisor) | allow | allow | PASS |
| A/D10 | agreement.photo: unrelated advisor | deny | deny | PASS |
| A/D10 | agreement.photo: unrelated broker | deny | deny | PASS |
| A/D10 | agreement.photo: unrelated subcity_admin | deny | deny | PASS |
| A/D10 | agreement.photo: intake_agent | deny | deny | PASS |
| A/D10 | agreement.photo: super_admin, not a capturer | deny | deny | PASS |
| A | offer.property_side_respond: advisor with no tie to the listing | deny | deny | PASS |
| A | offer.report_fall_through: advisor with no tie to the listing | deny | deny | PASS |
| A | deal.verify: advisor with no tie to the listing | deny | deny | PASS |
| A | deal.finance: advisor with no tie to the listing | deny | deny | PASS |
| B1 | _* functions executable by anon/authenticated (only the RLS helper may be) | _is_my_customer | _is_my_customer | PASS |
| B1 | _* functions executable by anon | 0 | 0 | PASS |
| B1 | _require_scheduler no longer exists | 0 | 0 | PASS |
| B1 | UserRole has no call_center_agent | false | false | PASS |
| B1 | F3 authenticated-callable SECURITY DEFINER fns with no actor check (allow-list: public reads and a trigger function; notify_saved_search_matches is the finding) | get_boost_options,get_public_offer_counts,handle_new_user,list_cities,list_sub_cities | get_boost_options,get_public_offer_counts,handle_new_user,list_cities,list_sub_cities,notify_saved_search_matches | **FAIL** |
| B2 | get_my_requirements as Alpha Audit leaks none of Bravo Zulu's data | none | none | PASS |
| B2 | get_my_appointments as Alpha Audit leaks none of Bravo Zulu's data | none | none | PASS |
| B2 | get_my_offers as Alpha Audit leaks none of Bravo Zulu's data | none | none | PASS |
| B2 | get_my_notifications as Alpha Audit leaks none of Bravo Zulu's data | none | none | PASS |
| B2 | positive control: get_my_requirements as Alpha Audit returns the caller's own row | present | present | PASS |
| B2 | positive control: get_my_appointments as Alpha Audit returns the caller's own row | present | present | PASS |
| B2 | positive control: get_my_offers as Alpha Audit returns the caller's own row | present | present | PASS |
| B2 | get_offer_thread(Bravo Zulu's offer) as Alpha Audit | denied or empty | denied or empty | PASS |
| B2 | get_offer_contact(Bravo Zulu's offer) as Alpha Audit | denied or empty | denied or empty | PASS |
| B2 | get_offer_agreement(Bravo Zulu's offer) as Alpha Audit | denied or empty | denied or empty | PASS |
| B2 | direct SELECT public.offers as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.property_requirements as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.showing_requests as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.customers as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.activities as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.follow_ups as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.customer_contacts as Alpha Audit: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | get_my_requirements as Bravo Zulu leaks none of Alpha Audit's data | none | none | PASS |
| B2 | get_my_appointments as Bravo Zulu leaks none of Alpha Audit's data | none | none | PASS |
| B2 | get_my_offers as Bravo Zulu leaks none of Alpha Audit's data | none | none | PASS |
| B2 | get_my_notifications as Bravo Zulu leaks none of Alpha Audit's data | none | none | PASS |
| B2 | positive control: get_my_requirements as Bravo Zulu returns the caller's own row | present | present | PASS |
| B2 | positive control: get_my_appointments as Bravo Zulu returns the caller's own row | present | present | PASS |
| B2 | positive control: get_my_offers as Bravo Zulu returns the caller's own row | present | present | PASS |
| B2 | get_offer_thread(Alpha Audit's offer) as Bravo Zulu | denied or empty | denied or empty | PASS |
| B2 | get_offer_contact(Alpha Audit's offer) as Bravo Zulu | denied or empty | denied or empty | PASS |
| B2 | get_offer_agreement(Alpha Audit's offer) as Bravo Zulu | denied or empty | denied or empty | PASS |
| B2 | direct SELECT public.offers as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.property_requirements as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.showing_requests as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.customers as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.activities as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.follow_ups as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | direct SELECT public.customer_contacts as Bravo Zulu: rows of other customers visible | 0 (or no access) | 0 (or no access) | PASS |
| B2 | get_my_requirements as anonymous guest | denied or empty | denied or empty | PASS |
| B2 | get_my_appointments as anonymous guest | denied or empty | denied or empty | PASS |
| B2 | get_my_offers as anonymous guest | denied or empty | denied or empty | PASS |
| B2 | get_my_notifications as anonymous guest | denied or empty | denied or empty | PASS |
| B3 | 4a: guest phone X + signup with phone X VERIFIED -> linked | 228f2fab-36bf-483f-a9e9-2ac34ae36b80 | 228f2fab-36bf-483f-a9e9-2ac34ae36b80 | PASS |
| B3 | 4b: email-only signup, phone Y typed but UNVERIFIED -> not linked | null | null | PASS |
| B3 | 4b: the unverified phone is not reported as a verified contact | 0 | 0 | PASS |
| B4 | get_broker_showing before the OTP: customer phone absent | absent | absent | PASS |
| B4 | get_broker_showing before the OTP: only the customer first name | absent | absent | PASS |
| B4 | get_offer_thread as owner: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_offer_thread as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_offer_contact as owner: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_offer_contact as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | owner_list_offers as owner: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_broker_dashboard as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_broker_notifications as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | list_broker_deals as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | list_broker_listings as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | get_my_requirements as customer: no activity body / follow-up notes | clean | clean | PASS |
| B4 | get_my_appointments as customer: no activity body / follow-up notes | clean | clean | PASS |
| B4 | get_my_offers as customer: no activity body / follow-up notes | clean | clean | PASS |
| B4 | get_my_notifications as customer: no activity body / follow-up notes | clean | clean | PASS |
| B4 | get_broker_showing as broker: no activity body / follow-up notes / customer phone | clean | clean | PASS |
| B4 | public RPCs whose body touches activities/follow_ups (write-only: complete_broker_showing logs an activity) | complete_broker_showing | complete_broker_showing | PASS |
| B4 | public RPCs that SELECT activity body or follow-up notes | (none) | (none) | PASS |
