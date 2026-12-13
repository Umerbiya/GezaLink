# Stage 3: Account lifecycle and trust & safety

Goal: an account can be deleted completely, from web and app; removing a bad actor takes their listings down; nothing a seeker reads on a live listing changes without passing the checks a submission passes. Every phase here is a behaviour change, and three of them add migrations.

## R3.1 Account deletion: the SQL door, the service and the web flow

- **Type:** build
- **Resolves:** AUD-004
- **Depends on:** R2.4
- **Decision:** DEC-1

**Goal & scope.** One SQL door deletes the caller's account by DEC-1's rules in one transaction. After the commit, access is cut everywhere. The portal uses it. **Out of scope:** the mobile screen (R3.2), data export (record as a follow-up if product wants it).

**Target.**
- a new migration `…_v2_account_deletion` (named after the newest folder, R1.4);
- `packages/api/src/modules/identity/{account-deletion.ts,actions.ts,index.ts}`;
- `packages/core-sdk/src/contracts/identity.ts` (`identity.deleteMyAccount`, `DELETE /v1/me`), its `index.ts`;
- `apps/api/src/routes/v1/contracts.ts` (`HANDLERS`), then `pnpm generate:api`;
- `modules/identity/access.ts` (`propagateAccess`), `packages/auth` admin helpers (delete user, accounts, sessions);
- `packages/api/src/core/permissions.ts` + `docs/architecture/permission-matrix.md` (key `account.delete`, `own`, role `user`);
- the notification catalog `modules/notifications/templates.ts` (`account.deleted`, en + am), then `pnpm --filter @Gezalink/api generate:notification-seed` and a migration for the seed row;
- `apps/portal/components/marketplace/profile-form.tsx`, `packages/api/src/public/member-account.ts` (delete `requestAccountDeletion`);
- `docs/architecture/marketplace.md`, the privacy page copy (`apps/portal/messages/{en,am}.json`).

**Steps.**
1. Write the SQL door `_delete_my_account(p_reason text)`: SECURITY DEFINER, caller from `auth.uid()`, must be role `user` (staff refused), status `active` or `suspended`, not already deleted. In one transaction, **only through existing doors**:
   - archive every non-terminal listing (`_transition_listings`); the existing triggers cancel boosts, decline or rescind offers, cancel viewings and close threads;
   - cancel a live subscription (its cancel door, effective now);
   - cancel `awaiting_payment` orders (`_move_order`);
   - set `status = 'deleted'` and `deleted_at`;
   - scrub PII: `full_name` → 'Deleted user', `email` → NULL, `phone_number` → the existing tombstone pattern if NOT NULL is enforced, `avatar_url`, `telegram_username`, `contact_channels` → empty, the agency profile's public fields;
   - write an `audit_logs` row (`account_deleted_by_owner`);
   - enqueue `account.deleted` to the **pre-scrub** email (the job reads the address from its payload).
2. Service `deleteMyAccount(tx, actor, input)` with `assertCan(actor, 'account.delete')`, requiring a recent re-auth (`requireRecentReauth`, the same as staff removal). After the commit:
   - `propagateAccess` (deny-list);
   - delete the Better Auth user, its accounts and every session;
   - delete the avatar and agency images (best effort).

   A failure after the commit queues an idempotent `account.purge_auth` outbox job instead of failing the request (add its handler to `apps/api/src/jobs/handlers.ts`).
3. Contract + handler + `pnpm generate:api`. `idor-sweep.test.ts`: list `/v1/me` as self-scoped.
4. Portal: replace the profile form's delete with the new action. The confirmation dialog says what happens (listings archived, plan ended, invoices kept for tax). Delete `requestAccountDeletion`.
5. Docs: `marketplace.md` (an "Account deletion" section), privacy page wording (invoices kept, chat purged after 90 days, Q8).

**Edge cases / rollback.**
- A listing `under_offer`: archiving runs `fn_offers_follow_listing` and rescinds or declines. Test it.
- A user with a `payment_submitted` order awaiting Finance: do not cancel it (money may have moved). Leave it to Finance, and list it in the audit row.
- Invoices are immutable and keep the buyer snapshot (legal record).
- The money tables are written only by their doors (S7.1 grants).
- Rollback: the door is additive; reverting the UI leaves it unused.

**Verification & acceptance.**
- `account-deletion.db.test.ts`, as the real roles:
  - listings archived and not discoverable; offers and viewings closed with cards;
  - subscription cancelled; `awaiting_payment` orders cancelled, `payment_submitted` untouched;
  - status `deleted`, PII cleared; audit row and notification job present;
  - a second call refused; staff refused; a suspended user allowed;
  - `assertTransitionGuarded` still holds for the touched entities.
- A service test: the post-commit steps run, and a failure queues `account.purge_auth`.
- An API contract test.
- Manual on web: after deletion, the old password and Google sign-in fail, and a session opened in another browser is refused on its next request (or named as not run).

## R3.2 Account deletion in the mobile app

- **Type:** build
- **Resolves:** AUD-005
- **Depends on:** R3.1

**Goal & scope.** The app offers "Delete account" reachable from Account, re-authenticates, calls `identity.deleteMyAccount`, and signs out locally. A public web page explains deletion for store listings. **Out of scope:** the store submission itself (R6.2).

**Target.** A new `marketplace-app/src/app/account-delete.tsx`, `src/app/(tabs)/account.tsx` (the entry), the i18n files (en + am), `src/lib/deep-link.ts` (`/account/delete`) and its fixture `packages/core-sdk/src/__fixtures__/notification-links.json` if a template links there, `marketplace-app/src/lib/chat-errors.ts` or the general error map for the new codes, the portal page `apps/portal/src/app/[locale]/(public)/account/delete/page.tsx` (public, explains and links to sign-in).

**Steps.**
1. Screen: an explanation (the same facts as the web dialog), a re-auth step (password, or phone OTP for phone-only accounts), a confirm control, the call, then `authClient.signOut()` and the local store cleared.
2. Error copy for `account_suspended` (a suspended user may delete), `reauth_required` and `rate_limited`, in en and am.
3. Public web page `/account/delete` (Google Play asks for a web path **[policy UNVERIFIED; check the current Play text]**).

**Edge cases.** No network after the confirm: show the error and do not sign out. A 401 after deletion on another device is the expected path to the sign-in screen.

**Verification & acceptance.** `npx tsc --noEmit`, `npx eslint .`, `npm test` (a test for the screen's state machine); the portal page test. Manual on a device: delete, then sign-in with the old credentials fails (or named as not run).

## R3.3 Removing an account takes its listings down

- **Type:** build
- **Resolves:** AUD-029
- **Depends on:** R3.1
- **Decision:** DEC-9

**Goal & scope.** When staff move a profile to `deleted` (remove access), its listings leave the marketplace in the same transaction, by DEC-9's choice. Suspension keeps them up, as documented. **Out of scope:** changing suspension semantics.

**Target.** A migration replacing `_set_profile_status` (users-staff migration `20261212100000`), `packages/api/src/role-assignment.ts` (`getBlockImpact` text), `apps/portal` user detail and moderation confirm dialogs (they show "N live listings will be archived"), `docs/ops/moderation.md`, `marketplace.md`.

**Steps.**
1. In `_set_profile_status`, for `p_status = 'deleted'`, archive the profile's non-terminal listings through `_transition_listings` (or the shared helper R3.1 introduced), recording the count in the audit row. With DEC-9 = hide: add the owner's status to the discoverability read instead, and write a test pinning the TS and SQL forms (`listing-visibility.db.test.ts`).
2. Show the impact before confirming: `getBlockImpact` already returns `activeListings`. Make the dialog say they will be archived.
3. Runbook update.

**Edge cases / rollback.** Reinstating a removed account is refused today (`invalid_status` from `deleted`), so archiving is consistent with that. Listings `under_offer` follow the same triggers as R3.1.

**Verification & acceptance.** A DB test: an Admin removes a user with 2 active listings and 1 draft; afterwards 0 are discoverable, the draft is archived, the audit row has the count, and suspension leaves the listings active. Portal test of the dialog text.

## R3.4 The text policy runs on every live edit

- **Type:** build
- **Resolves:** AUD-007
- **Depends on:** R1.3
- **Decision:** DEC-2

**Goal & scope.** A wording edit to an `active` / `under_offer` listing passes the same `text_policy` check as a submission before it is written. **Out of scope:** changing the policy's word lists or patterns.

**Target.** `packages/api/src/modules/listings/{service.ts,checks/text-policy.ts,checks/run.ts}`, `listing_spot_checks` writes (through `_record_listing_check_run` / the spot-check function), the error maps (`apps/portal/lib/…` wizard copy, `marketplace-app/src/lib/listing-errors.ts`), `apps/api/src/__tests__/error-contract.test.ts` (count), `docs/architecture/marketplace.md:82`.

**Steps.**
1. In `updateListing`, for live statuses, run the pure text-policy function (policy from `moderation_text_policy()`) over the **resulting** title, description, neighbourhood and display name:
   - **fail** → `DomainError('text_policy_violation', { fields, stripped })`, and nothing is written;
   - **warn** → write, and request a spot check (`trigger: 'live_edit'`), at most one open per listing.
2. The same in `saveDraft` when the listing is live (the S3.5 wizard autosave path), if it can write live wording.
3. Copy for `text_policy_violation` (en, am) in both clients, showing the stripped suggestion as the submit flow does.

**Edge cases.** Listings that already contain a phone number are not touched retroactively. Optionally give moderators a read-only report query (in the runbook). The spot-check queue must not flood: one open live-edit spot check per listing.

**Verification & acceptance.**
- DB tests on an active listing:
  - adding "call 0911 234 567" to the description takes the warn path (spot check row, text applied);
  - a banned word is refused and nothing is written;
  - a clean wording change applies with no spot check.
- `listings-contracts.test.ts` and the portal and app error-map tests pass.

## R3.5 Replacing photos on a live listing goes through review

- **Type:** build
- **Resolves:** AUD-008
- **Depends on:** R1.3
- **Decision:** DEC-2

**Goal & scope.** Replacing more than the DEC-2 share of a live listing's approved photos creates (or extends) a pending revision, and the new photos stay hidden until a moderator applies it. Smaller changes apply, are analysed, and can trigger a spot check. **Out of scope:** the analysis job itself.

**Target.** A migration (an `approved_media_ids uuid[]` on `listings` stamped by the approve and apply doors, or `listing_media.pending_revision_id`; choose the smaller), `packages/api/src/modules/listings/{media.ts,revisions.ts,rules.ts,moderation.ts}`, `apps/api/src/routes/v1/media.ts`, the public reads that list media (`public/listing-detail.ts`, `mobile_listings` / media direct read) so hidden photos are excluded, the moderation console's revision view (show the photo diff).

**Steps.**
1. Stamp the approved media set at approval (`approveListing`, `_auto_publish_listing`) and when a revision is applied.
2. In `media.ts`, compute `photosReplacedRatio` against that set on every add, remove or reorder, and pass it to `assessMaterialChange`.
3. Above the threshold: new media rows are hidden and attached to the pending revision (merged into an existing one). Below: apply as today, and an analysis `warn` (duplicate, blank) requests a spot check.
4. Revision apply or reject: apply unhides the new photos and removes the replaced ones; reject deletes the hidden ones.
5. The moderation view shows old and new photos side by side.

**Edge cases / rollback.** Reordering is not replacement. A listing with no stamped set (approved before this migration) uses its current media as the baseline at the first edit. The migration is additive; a revert leaves the column unused.

**Verification & acceptance.** DB tests:
- replacing 3 of 4 photos → revision pending, public read shows the old 4;
- applying it → the new photos visible;
- rejecting it → the hidden photos deleted;
- replacing 1 of 4 → applied, analysis job queued.

A moderation console test of the diff view.

## Exit gate

- R3.1–R3.5 done; the DB suites on a scratch DB pass; the mobile checks pass.
- Manual walkthrough on a local stack: delete an account on web and on the app; remove an account as Admin; edit a live listing with a phone number and with half its photos replaced. Record each result.
- `docs/architecture/marketplace.md` and `permission-matrix.md` updated.
- Trailer: `Dec13-Gate: 3`.
