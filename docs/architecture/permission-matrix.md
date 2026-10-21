# Permission matrix (authoritative per-cell table)

This is the cell-by-cell table `PERMISSION_MATRIX` (`packages/api/src/domain/permissions.ts`) was transcribed from. `packages/api/src/__tests__/permissions-doc-parity.test.ts` reads this file and fails on any cell where the document and the code disagree on grant vs. deny, apart from the divergences it lists with reasons. `docs/architecture/workflow.md` §5.3 is the readable summary; this file is the one the test checks.

Extracted unchanged from `docs/new/implementation_plan/stage-2.md` §2.1 and §2.6 (archived at commit `3ddd570`) on 2026-10-20. When you add or change an action, update this table, the matrix and `workflow.md` §5.3 together.

"scope" = intake by `intake_city_assignments`, subcity_admin by sub-city, city_admin by city, advisor by `current_advisor_id`.

## §2.1 Actions

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | customer (self) | property side | executor | city_finance |
|---|---|---|---|---|---|---|---|---|---|
| customer.read (360) | scope | customers with a requirement they currently own | scope | scope | ✓ | own (limited) | – | – | – |
| customer.create / find | scope | ✓ (for a requirement they own) | – | – | ✓ | via entry RPCs | – | – | – |
| customer.update (name, contacts, prefs) | scope | own customers | – | – | ✓ | own profile only | – | – | – |
| customer.set_status | – | – | – | scope | ✓ | – | – | – | – |
| customer.merge | – | – | – | scope | ✓ | – | – | – | – |
| inquiry.handle (link / unreachable / spam) | scope | – | – | – | ✓ | – | – | – | – |
| requirement.create | scope | ✓ (own customer; becomes theirs) | – | – | ✓ | via entry RPCs | – | – | – |
| requirement.update_criteria | scope while `new/qualifying` | owner while `active/paused` | – | – | ✓ | – | – | – | – |
| requirement.qualify / activate | scope | – | – | – | ✓ | – | – | – | – |
| requirement.assign (initial) | scope | – | – | – | ✓ | system | – | – | – |
| requirement.reassign | only if current advisor blocked/revoked | – (no self-reassign) | advisors of own sub-city | scope | ✓ | – | – | – | – |
| requirement.pause / resume | – | owner | – | – | ✓ | – | – | – | – |
| requirement.cancel | scope while `new/qualifying` | owner | scope | scope | ✓ | own (`customer_cancelled`) | – | – | – |
| requirement.fulfill | system only (deal verified) | | | | | | | | |
| requirement.expire | system only (cron) | | | | | | | | |
| requirement.merge / move_listing | scope while `new/qualifying` | owner (both sides) | – | – | ✓ | – | – | – | – |
| shortlist.write | scope while `new/qualifying` | owner | – | – | ✓ | mark interest/reject on own | – | – | – |
| activity.log | scope | owner | – | – | ✓ | – | – | – | – |
| follow_up.schedule | scope | owner | – | – | ✓ | – | – | – | – |
| follow_up.complete | assignee | assignee | – | – | ✓ | – | – | – | – |
| showing.book | scope | owner | – | – | ✓ | – (D2) | – | – | – |
| showing.assign_executor (before start) | scope | owner | scope | scope | ✓ | – | – | – | – |
| showing.reschedule | scope | owner | – | – | ✓ | – | – | ✓ (any role) | – |
| showing.cancel | scope | owner | scope | scope | ✓ | own, before `in_progress` | – | `owner_cancelled` only | – |
| showing.start / verify_otp / complete / no_show / outcome | – | when executor | when executor | when executor | **no** | – | premium broker when executor | ✓ (authorization = being the assigned executor; D6) | – |
| calendar.manage_own | – | ✓ | ✓ | ✓ | – | – | broker (partner-app) | – | – |
| showing.flag_bypass | – | – | scope | scope | ✓ | – | – | – | – |
| offer.draft | – | owner | – | – | – | – | – | – | – |
| offer.guest_verify / guest_draft / guest_cancel (phone-only customer) | scope (own city) | owner | – | scope (own city) | ✓ | – | – | – | – |
| offer.confirm_draft | – | – | – | – | – | own | – | – | – |
| offer.submit | – | owner (on behalf, consent) | – | – | – | own | – | – | – |
| offer.customer_side_respond (counter/accept/reject/withdraw) | – | owner (on behalf, consent) | – | – | – | own | – | – | – |
| offer.property_side_respond | on behalf (consent) | **never** | scope, on behalf | – | ✓ on behalf | – | ✓ | – | – |
| offer.report_fall_through | – | owner | scope | – | ✓ | own | ✓ | – | – |
| offer.outreach_log / nudge | – | owner | – | – | ✓ | – | – | – | – |
| offer.ghost_call / resolve_off_platform | scope | owner (customer-side ghosts) | – | – | ✓ | – | – | – | – |
| lister_task.resolve | scope | owner (own requirement's tasks) | – | – | ✓ | – | – | – | – |
| reservation.extend | scope | – | scope | scope (City Admin added 2026-10-20: the code always allowed it) | ✓ | – | – | – | – |
| agreement.create / fill / tenant_signed (D10) [1] | – | **when capturer** (owner of the offer's requirement, or executor of the completed showing) | when capturer | when capturer | **no** | – | premium broker when capturer | ✓ when executor of the completed showing | – |
| agreement.edit (after create) | – | `filled_by` only | `filled_by` only | `filled_by` only | no | – | `filled_by` only | – | – |
| agreement.owner_signed / photo + bind code | – | `filled_by` | `filled_by` or designated closer | `filled_by` or designated closer | no | – | `filled_by` or designated closer | – | – |
| agreement_code.hold (custody; be allocated) | – | ✓ | ✓ | ✓ | – | – | premium broker | – | – |
| agreement_code.issue / allocate / void | – | – | – | ✓ (own city) | ✓ | – | – | – | – |
| reservation_conflict.resolve | – | – | scope | scope | ✓ | – | – | – | – |
| deal.close (confirms the bound code) | – | **never** (D10, D4) | designated closer | designated closer | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.resubmit (after finance asks for a correction) | – | – | designated closer, or whoever closed | designated closer, or whoever closed | ✓ (support) | – | premium broker when designated closer, or who closed | – | – |
| deal.abandon (a deal awaiting correction) | – | – | designated closer, or whoever closed | ✓ (own city, or as closer) | ✓ (support) | – | premium broker when designated closer, or who closed | – | – |
| deal.verify / reject / finance | – | – | – | – | ✓ (manual override) | – | – | – | ✓ |
| offers / showings / requirements read (oversight) | scope (read) | owner | scope | scope | ✓ | own | own listing | own showings | deal-linked only |

## §2.6 Showing execution

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | executor |
|---|---|---|---|---|---|---|
| showing.book | scope | owner | – | – | ✓ | – |
| showing.assign_executor (before start) | scope | owner | scope | scope | ✓ | – |
| be assigned as executor (eligibility) | – | ✓ (own requirement, or cover advisor in the listing's city) | ✓ (listing's sub-city) | ✓ (listing's city) | – | – |
| showing.start / verify_otp / complete / no_show / outcome | – | **when executor** | **when executor** | **when executor** | **no** (cancel/reassign only) | ✓ |
| calendar.manage_own | – | ✓ | ✓ | ✓ | – | – |

## §2.7 Admin-module actions (Oct-19 plan P2.3 step 2)

These rows are the inline role checks of `finance.ts`, `payouts.ts` and `users.ts`, transcribed unchanged: moving a rule into the matrix must not widen or narrow it. Per-row data scoping (a City Finance user sees their own city's deals) stays in the queries. `user.manage` only says which roles may attempt user administration; the hierarchy of *whom* each may manage (a SubCity Admin provisions advisors of their own sub-city, a City Admin the staff of their city) stays a precondition inside `users.ts`.

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | customer (self) | property side | executor | city_finance |
|---|---|---|---|---|---|---|---|---|---|
| finance.verify / reject | – | – | – | – | – | – | – | – | ✓ |
| finance.settle (submit / confirm commission payment) | – | – | – | – | – | – | – | – | ✓ |
| finance.adjust (request adjustment / reversal) | – | – | – | – | – | – | – | – | ✓ |
| payout.approve | – | – | – | – | ✓ | – | – | – | ✓ |
| payout.settle / reject | – | – | – | – | – | – | – | – | ✓ |
| variance.approve | – | – | – | ✓ | ✓ | – | – | – | – |
| deal.manual_override / adjustment.decide | – | – | – | – | ✓ | – | – | – | – |
| user.manage (provision / role / block / edit) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| boost.configure (packages, bank accounts) | – | – | – | – | ✓ | – | – | – | – |
| boost.review (approve / reject) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| broker_application.review (approve / reject) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| broker.manage (create / status / delete / compliance) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| broker.set_tier | – | – | – | ✓ | ✓ | – | – | – | – |
| commission_rule.manage (create / decide proposals) | – | – | – | – | ✓ | – | – | – | – |
| commission_rule.propose | – | – | – | ✓ | – | – | – | – | – |
| payment_account.manage | – | – | – | – | ✓ | – | – | – | – |
| geography.manage_city | – | – | – | – | ✓ | – | – | – | – |
| geography.manage_subcity | – | – | – | scope (own city) | ✓ | – | – | – | – |
| dispute.resolve | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| dispute.raise (deal / payout) | – | – | – | scope (own city) | ✓ | – | via entry RPCs | – | scope (own city) |
| listing_report.review | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| listing.create | – | – | ✓ | ✓ | ✓ | – | ✓ (a broker creating their own) | – | – |
| listing.edit (update / publish / renew / delete) | – | – | – | ✓ | ✓ | – | ✓ (own listing) | – | – |
| listing.review (approve / reject / boost / unboost) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| listing.close (close / reopen) | – | – | ✓ | ✓ | ✓ | – | ✓ (own listing) | – | – |
| listing.media (media, ownership documents) | – | – | ✓ | ✓ | ✓ | – | ✓ (own listing) | – | – |
| listing.configure (map visibility) | – | – | – | ✓ | ✓ | – | – | – | – |
| listing.reclassify | – | – | – | – | ✓ | – | – | – | – |
| verification.review (ownership / identity) | – | – | ✓ | ✓ | ✓ | – | – | – | – |
| verification.upload_identity | – | – | ✓ | ✓ | ✓ | ✓ (own profile) | – | – | – |
| subcity_profile.manage | – | – | – | ✓ | ✓ | ✓ (own profile) | – | – | – |
| system_config.edit | – | – | – | ✓ | ✓ | – | – | – | – |
| system_config.edit_financial | – | – | – | – | ✓ | – | – | – | – |
| commission.escalate | – | – | – | – | – | ✓ (own commission) | – | – | – |
| lease.renew | – | – | ✓ (when the listing's designated closer) | ✓ | ✓ | – | ✓ (owner or broker of the listing) | – | – |
| document.upload | – | – | ✓ | ✓ | ✓ | – | ✓ (own listing) | – | – |
| owner_listing.create | – | – | – | – | – | – | ✓ (a tenant with the owner flag) | – | – |
| owner_listing.edit (update / submit / renew / boost request / delete) | – | – | – | – | – | – | ✓ (own listing) | – | – |
| owner_listing.media | – | – | – | – | – | – | ✓ (own listing) | – | – |
| owner_listing.verify (ownership documents) | – | – | – | – | – | – | ✓ (own listing) | – | – |
| owner_listing.read (own listing, media, boost and verification status) | – | – | – | – | – | – | ✓ (own listing) | – | – |
| report.read (platform reports) | – | – | – | scope (own city) | ✓ | – | – | – | – |
| broker_integrity.read (variance / mismatch / dispute rates) | – | – | – | ✓ | ✓ | – | – | – | ✓ |
| legacy.resolve (old CRM link to its destination) | ✓ | ✓ | ✓ | ✓ | ✓ | – | – | – | ✓ |

### Owner self-serve rows (P5.2)

`owner_listing.*` are the owner's own surface (`public/owner-*.ts`), not a second copy of `listing.*`: no staff column grants them, because staff reach a listing through `listing.*` and `listing.*` deliberately never admitted a tenant owner. The property-side cell is the listing's *responder as the actor stands to it*: the owner, or the assigned broker where the action always allowed one (media, verification, renew, boost), and the owner alone for editing, submitting and deleting (`ownerOnly` in `public/owner-authz.ts`). `owner_listing.create` has no listing yet, so its cell is the `is_owner` capability flag (`Actor.isOwner`, loaded by `loadActor`). Broker listing actions in `public/broker.ts` use `listing.create` / `listing.edit` with `local_broker_id` as the responder.

`public/*` Server Actions that are not on a row opt out with `// permissions: n/a — <reason>` (authentication entry points, rows confined to the signed-in user, SQL-authorized RPCs, guest endpoints). `public-actions-permissions.test.ts` requires one or the other for every export.
