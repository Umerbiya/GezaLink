# Permission matrix (v2, authoritative per-cell table)

This is the cell-by-cell table `PERMISSION_MATRIX` (`packages/api/src/core/permissions.ts`) is checked against. `packages/api/src/__tests__/permissions-doc-parity.test.ts` reads this file and fails on any cell where the document and the code disagree on grant vs. deny. It replaces the v1 table (nine columns, 90-odd keys of the brokerage workflow), which is in git history before the S1.6 commit. When you add or change a key, update this table, the matrix and `docs/nov_30/spec/roles-and-permissions.md` §3 together.

Source: `docs/nov_30/spec/roles-and-permissions.md` §3 (S1.6). The deviations from the spec's table are listed at the bottom.

## Reading the table

- ✓ = allowed. **own** = only on rows the actor owns or takes part in. `–` = denied.
- "Seeker" and "lister" are not roles. They are the relationship a `user` has to a listing or thread, and the `user` role is evaluated against **both** user columns; any grant wins. A listing's lister is `listingOwnerId`; the owner of any other row is `ownerId`; a thread, offer or viewing lists its `participantIds`.
- Staff roles (`admin`, `moderator`, `finance`) own one column each. Staff cannot list, chat or buy, so the two user columns never apply to them.
- `profiles.role` is the v2 enum (`UserRole`: admin, moderator, finance, user) since the S2.3 migration, and nothing is mapped at read time: `parseRole()` (`@Gezalink/core-sdk/roles`) accepts exactly a v2 value, and a stale v1 string is no role. The migration's mapping (decision R8) is `super_admin` → admin, `city_admin` → moderator, `city_finance` → finance, everything else (`subcity_admin`, `intake_agent`, `advisor`, `local_broker`, `tenant`) → user.

## Rules that apply to every key

1. **Status.** `profiles.status` (`ProfileStatus`: active, suspended, deleted; the S2.3 migration mapped v1 `blocked` → suspended and `revoked` → deleted). `deleted` is denied everything. `suspended` keeps the read keys and loses every write key; the denial is `account_suspended` (`ASSIGNMENT_BLOCKED` on the portal's `AppError` path).
2. **Separation of duties.** On a write key a staff member is refused when the row is theirs (`ownerId` or `listingOwnerId` is the actor). So finance cannot confirm an order whose `user_id` is their own profile, and no staff member can suspend or promote themselves. The database rejects the order case as well (Stage 4). `own` cells are exempt: they are the grant that asks for ownership.
3. **Fail-closed facts.** A rule that needs a fact denies when the caller did not load it.
4. **A badge is never a permission input.**

## Actions

| Action | user (seeker) | user (lister, own) | moderator | finance | admin |
|---|---|---|---|---|---|
| listing.create | ✓ (becomes lister) | ✓ | – | – | – |
| listing.update / listing.submit | – | own | – | – | – |
| listing.pause / listing.resume / listing.archive | – | own | – | – | – |
| listing.mark_rented_sold / listing.reopen | – | own | – | – | – |
| listing.renew | – | own | – | – | – |
| listing.boost / listing.boost_cancel | – | own | – | – | – |
| listing.approve / listing.reject | – | – | ✓ | – | ✓ |
| listing.remove (take-down) | – | – | ✓ | – | ✓ |
| listing.report | ✓ | – (own listing) | – | – | – |
| report.resolve | – | – | ✓ | – | ✓ |
| verification.submit | ✓ (own) | ✓ (own) | – | – | – |
| agency.manage | ✓ (own) | ✓ (own) | – | – | – |
| verification.review / verification.revoke | – | – | ✓ | – | ✓ |
| conversation.start | ✓ | own (own thread) | – | – | – |
| message.send | own (own thread) | own (own thread) | – | – | – |
| conversation.read | own (own thread) | own (own thread) | – | – | – |
| conversation.read_reported | – | – | ✓ (only threads with an open report) | – | ✓ |
| user.block | ✓ | ✓ | – | – | – |
| notification.preferences | own | own | own | own | own |
| offer.submit / offer.withdraw | ✓ | – (own listing) | – | – | – |
| offer.counter (either side) | ✓ (seeker side) | own (lister side) | – | – | – |
| offer.accept / offer.decline | – | own | – | – | – |
| viewing.request / viewing.cancel | ✓ | – (own listing) | – | – | – |
| viewing.confirm / viewing.decline / viewing.reschedule | – | own | – | – | – |
| contact.reveal_phone | ✓ | – (own) | – | – | – |
| contact.preferences | own | own | – | – | – |
| order.create | ✓ (own, by construction) | ✓ (own, by construction) | – | – | – |
| order.cancel / payment.submit_receipt | own | own | – | – | – |
| subscription.manage | own | own | – | – | – |
| payment.confirm / payment.reject | – | – | – | ✓ | ✓ |
| payment.refund / entitlement.grant | – | – | – | ✓ | ✓ |
| invoice.read | own | own | – | ✓ | ✓ |
| catalog.manage / plan.manage / bank_account.manage | – | – | – | – | ✓ |
| user.suspend / user.reinstate | – | – | ✓ (plain users only) | – | ✓ |
| staff.manage (grant or revoke staff roles) | – | – | – | – | ✓ |
| location.manage / settings.manage / feature_flag.manage | – | – | – | – | ✓ |
| audit.read | – | – | own (own actions) | own (own actions) | ✓ |
| report.revenue | – | – | – | ✓ | ✓ |
| analytics.listing (views, leads) | – | own | – | – | ✓ |

`read` keys (kept by a suspended actor): `conversation.read`, `conversation.read_reported`, `invoice.read`, `audit.read`, `report.revenue`, `analytics.listing`. Every other key is a write.

## Where the code is stricter than, or different from, the spec table

Each is a narrowing, never a widening, except where marked.

1. **`listing.update` / `listing.submit` are split from `listing.create`.** The spec groups the three with a seeker ✓ "(becomes lister)". That fits `create` only: a user who creates a listing is its lister from then on. A seeker editing or submitting somebody else's listing is not a thing, so the seeker cell is `–`.
2. **`message.send` seeker cell is `own` (own thread).** The spec says ✓ for the seeker; a seeker can send into a thread they take part in, not into anyone's.
3. **`offer.counter` is one key for both sides.** The spec lists it in both the seeker and the lister row. The seeker cell is "not the listing's lister", the lister cell is "the listing's lister".
4. **Seeker ✓ means "not the lister of this listing"** for `listing.report`, `offer.*`, `viewing.request/cancel`, `contact.reveal_phone` and `conversation.start`, and needs `listingOwnerId` to be loaded. That is how the spec's "✗ (own listing)" lister cells are enforced. The service still checks that the offer or viewing being withdrawn or cancelled is the actor's own.
5. **`user.suspend` / `user.reinstate`, moderator cell: plain users only.** The spec says ✓. A moderator pointing it at an admin or at another staff member would be an escalation, so the cell needs `targetRole` and denies staff targets. Admin is unrestricted.
6. **`conversation.read_reported`, admin cell: ✓**, as in the spec (the "only threads with an open report" restriction sits on the moderator cell). Each read is audit-logged by the service (Stage 5).
7. **Not in this matrix:** the lister prerequisites of spec §2 (phone verified, account type). The tables now exist (S2.3); they are enforced in the services (S3.1, S5.x), next to the error codes the clients map (`phone_not_verified`, …).

8. **Staff reads of the catalog, the plans and the bank accounts (S4.1).** The spec's route table gives Finance "read" on `/admin/catalog`, `/admin/plans` and `/admin/bank-accounts`, and the matrix has no read key for them. The service asks `payment.confirm` (`assertCouldAct`): Admin and Finance, the people who check a transfer against its price and the account it went to. Moderator and `user` are refused. No new key, as the moderation console did for `listing.approve` (S3.3).

9. **Staff reads of a member's entitlements (S4.3).** The grant card on the admin user page reads the member's stock and ledger. The matrix has no read key for it, so the service asks `entitlement.grant` (`assertCan` with the member as the row): Admin and Finance, never for their own row, and a moderator is refused although they reach the user page. The two SQL read functions repeat the check (`_require_staff(admin, finance)`).

10. **Invoices and the Finance console (S4.7), no new keys.** A buyer reads their own invoices and downloads their PDF as `invoice.read` (`own`; a suspended buyer keeps it, it is a read key); Admin and Finance read every invoice the same way. The console's other reads (payment detail with receipts, the orders table, the invoices table, the company profile) ask `payment.confirm` (`assertCouldAct`, as note 8), the revenue report and both CSV exports ask `report.revenue`, and the SQL functions behind them repeat `_require_staff(admin, finance)`. A buyer's "billed to" details are a write of their own row, asked as `order.create` (a member who can buy; staff and a suspended member are refused). The seller's company profile is edited as `bank_account.manage` (Admin only): it is the company's own payment identity.

## Route rules and 2FA

- Admin routes: `apps/portal/lib/route-rules.ts` (`ROUTE_RULES`, spec §4). The route table is UX plus a coarse first gate; this matrix is the authorization.
- Sign-in: `packages/auth/src/two-factor-policy.ts`. `admin`, `finance` and `moderator` get a session only through the emailed-code second factor; there is no flag to turn it off. The check runs on the mapped role, so it holds before and after the enum migration.

## Opting out in `public/*` and `modules/*`

`public/*` Server Actions that are not on a row opt out with `// permissions: n/a — <reason>` (authentication entry points, rows confined to the signed-in user, SQL-authorized RPCs, guest endpoints). `public-actions-permissions.test.ts` requires one or the other for every export. `modules-permissions.test.ts` does the same for `modules/*/actions.ts` and the contract handlers.

11. **Messaging (S5.1): one key added, `conversation.read`.** The spec has no key for reading your own threads, and a suspended user must keep that read (rule 1), so the read gets its own `read` key: `own` for a participant on either user column, a plain denial for staff (staff reach a thread only through `conversation.read_reported`, which the SQL function narrows further: **Admin too needs an open report**, a step stricter than the spec's Admin ✓). Everything else a participant does in a thread (edit and delete a message, hide one, mark read, archive, mute, report) is a write on the thread and asks `message.send` with the thread's `participantIds`; opening one asks `conversation.start`, blocking asks `user.block`, and a moderator closing a report asks `report.resolve`. No `message.*` key beyond the spec's, as notes 8 to 10 did for the console reads.
12. **Offers (S5.2), no new keys.** The six spec keys are enough, with two readings the table does not spell out. (a) **A seeker answering the lister's counter** (accept it or decline it) has no cell: `offer.accept` and `offer.decline` are lister-only (✗ for the seeker). The spec's own transition table (§2) lets the seeker accept or decline a counter, so the service asks `offer.counter` for that act, the seeker side of the same negotiation (`not_lister`, needs `listingOwnerId`), and `offer.accept` / `offer.decline` when the actor is the listing's lister. Whose turn it is stays in SQL (`offer_not_your_turn`), not in the matrix. (b) **Reading your own offers** ("My offers", "Offers received", one offer, the card in a thread) asks `conversation.read` (`own` thread, participants as `participantIds`): an offer lives in a thread, a suspended user keeps it, and staff have no cell, so staff and strangers alike get `offer_not_found` from row security. Submitting asks `offer.submit` (the lister of the listing is refused), withdrawing `offer.withdraw`; rescinding an accepted offer is `listing.reopen` for the lister (the listing door `reopenListing`) and `offer.withdraw` for the seeker.
13. **Viewings (S5.3), no new keys.** The five spec keys are enough, with three readings the table does not spell out. (a) **The seeker confirming the lister's new times** has no cell (`viewing.confirm` is lister-only): the service asks `viewing.request`, the seeker side of the same negotiation, and whose turn it is lives in SQL (`viewing_not_your_turn`: the side that put the times on the table cannot confirm them). (b) **The lister cancelling** has no cell either (`viewing.cancel` is seeker-only): the service asks `viewing.decline`, the lister's side of "turn this down", and the SQL door allows either of the two people to cancel an open viewing. (c) **The lister recording the outcome** (completed, no-show) has no key: it asks `viewing.confirm`, since it is the second half of the act that key authorizes, and the door also checks the confirmed slot has ended (`viewing_not_over`). Reading your own viewings, one viewing and its calendar file ask `conversation.read` (a viewing lives in a thread; a suspended user keeps it); a person who is not one of the two sides gets `viewing_not_found` from row security and the SQL door, never `forbidden`, and staff get the same, because no staff role can read a viewing.
14. **Contact reveal and analytics (S5.4), no new keys.** `contact.reveal_phone` is the spec's own key (seeker ✓ is "not the listing's lister", so the lister is `forbidden`, staff are `forbidden`, a suspended member is `account_suspended`): the service asks it with `listingOwnerId`, and the SQL door `_reveal_phone` repeats what the matrix cannot know (verified phone, discoverable listing, no block either way, the daily limit). The lister's own counters and the trend (`listMyListingStats`, `getListingAnalytics`) ask `analytics.listing` (a `read` key, `own`; a suspended lister keeps it). The spec's "analytics = true" is a PLAN feature, not a role cell: the trend, the sources and the benchmark are read only when the lister's plan has it (`_has_analytics_plan`, SQL), and the SQL function refuses `analytics_not_in_plan` on its own. Admin passes the matrix cell but the SQL reads only the lister's own listings, so an admin gets `listing_not_found`: there is no staff analytics screen yet. Event capture (`recordListingEvents`) is open to a guest on purpose and carries a `// permissions: n/a` reason.
15. **Notification preferences (S5.5): one key added, `notification.preferences`.** The spec has no cell for a person's own notification switches, and every role has a bell (staff get notices too), so the key is `own` on every column, including the three staff roles. It is a `write` key: a suspended account is refused `account_suspended` and a deleted one everything. Reading your own matrix is a read of your own rows (the SQL function keys on `auth.uid()`), so `getMyNotificationPreferences` carries `// permissions: n/a`. The SQL doors (`_set_notification_preference`, `_set_notification_locale`) repeat the account check; "billing and security cannot be switched off" is not a role question and lives in the door and in a CHECK. Editing a template's wording is Admin only through `_update_notification_template` (`_require_staff(admin)`); there is no service function or screen for it yet, so it has no matrix key.
16. **The admin console (S6.1), no new keys.** `feature_flag.manage` and `settings.manage` are the spec's own keys, Admin only; both the read and the write of the flag console and the settings editor ask them (`assertCan`, `modules/admin/{flag-admin,settings}.ts`), and the SQL doors behind them repeat `_require_staff(admin)`. The dashboard is one read shaped by role: each section asks the key of the work it shows (`listing.approve` for the moderation queues, `payment.confirm` for the payment queue and today's revenue, `report.revenue` for boosts, subscriptions and the funnel), as `assertCouldAct`, and a role without the key gets `null` for that section rather than an empty one; the SQL function of each section repeats the role list. The marketplace counts (live listings, new listings and members) are for any staff role and ask `audit.read`, a key all three staff roles hold at some scope: it is the "is staff" test here, not a right to read the audit log. Suspended staff keep these reads and are refused the writes (a flag toggle, a settings save), as every `write` key does.
17. **The users and staff consoles (S6.2), no new keys.** The list and a person's page are reads for any staff role and ask `audit.read` as the "is staff" test (as note 16 does for the marketplace counts); `_users_search` and `_user_detail` repeat `_require_staff(admin, moderator, finance)`. A person's page is shaped by role like the dashboard, section by section, and a section the role does not hold is `null`: verifications and the reports against the person are the moderation work (Admin, Moderator), orders and subscriptions are the money (Admin, Finance, `payment.confirm`'s roles), the entitlement stock and the grant are `entitlement.grant` (Admin, Finance), and the audit trail follows `audit.read` as the matrix says: all of it for Admin, only the rows the caller wrote for Moderator and Finance (the SQL function filters on `actor_id`). Suspending and reinstating ask `user.suspend` / `user.reinstate` with the target's role in scope (a Moderator on a plain `user` only, `non_staff_target` otherwise, nobody on themselves); removing access (`deleted`, terminal) asks `staff.manage` and so is Admin only. All three are the one door `_set_profile_status`, which repeats the role rules, needs an active caller (`account_suspended`), writes the audit row and queues the person's notice in the same transaction (`account.suspended`, `account.reinstated`; a removal sends none). The staff console (`/admin/staff`) is `staff.manage` for the list, the invite and every role change; `_staff_assign` repeats `_require_staff(admin)`, refuses oneself, a promotion of someone who owns an open listing (`staff_owns_listings`: staff cannot list), a suspended or removed person, a role already held and the demotion of the last active Admin. Revoking a staff role puts the person on the deny-list at once (`propagateAccess`). Removing access and every staff change ask for a recent password confirmation (`requireRecentReauth`).
18. **`listing.report` is enforced in SQL (S7.1), no new key.** Both clients report through the `report_listing` RPC (the portal's `public/report-listing.ts` and the app's `POST /v1/reports/listing`), so the cell lives in the function, not in a TypeScript `assertCan`: a signed-in caller must be an active `user` who is not the listing's lister (`forbidden` for the lister and for staff, `account_suspended` for a suspended or removed account), and the listing must be discoverable (a draft, pending, removed or archived listing answers `not_found`, like an id that does not exist). **A guest may report** (no session, `reporter_id` NULL), a deliberate deviation from the seeker-only cell kept from Oct-19 P3.7: the portal rate limits it by IP (5 an hour). Tested in `packages/api/src/__tests__/security-review.db.test.ts`.
19. **Contact preferences: one key added, `contact.preferences`.** A lister chooses which of Call, WhatsApp and Telegram a seeker is offered after "Show contact" (`profiles.contact_channels`, `profiles.telegram_username`). The spec has no cell for it. It is an `own` write key on both user columns and denied to staff (who cannot list); a suspended account is refused `account_suspended`. The SQL doors `_my_contact_preferences` / `_set_my_contact_preferences` start with `_chat_uid()` and repeat the check. Reading which channels a listing offers (`_listing_contact_channels`) returns names only, never a number or a username, and is open to a guest like the listing page itself; the reveal itself stays `contact.reveal_phone`.
