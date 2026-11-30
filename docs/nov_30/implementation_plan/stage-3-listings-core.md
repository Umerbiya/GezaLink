# Stage 3: listings core (lifecycle, moderation, verification, badges, dashboard)

Goal: a professional self-serve listing flow, free for now (`billing_enforce = false`). Moderated, verified and badged. Release **R-C**.

References: `../spec/listing-lifecycle.md`, `../spec/roles-and-permissions.md` §5.

## S3.1 `listings` module: lifecycle service

- `modules/listings/transitions.ts`: the full transition table, with one function per door (`submitListing`, `approveListing`, `rejectListing`, `pauseListing`, `resumeListing`, `markClosed`, `reopenListing`, `renewListing`, `removeListing`, `archiveListing`).
- **Entitlement seam:** `submitListing` calls `billing.consumeListingSlot(tx, listing)`. In this stage it is a stub that always mints a `grant` slot, so the service is the same one Stage 4 uses. Stage 4 swaps in the real implementation without touching the listings code.
- `listing_revisions` for material edits on live listings. `listing_price_history` written on every price change, which drives the `price_reduced` badge.
- Contracts and endpoints: `POST /v1/listings`, `PATCH /v1/listings/:id`, `POST /v1/listings/:id/{submit,pause,resume,close,reopen,renew,archive}`, `GET /v1/me/listings`. The media endpoints move from the `owner_*` RPCs, which stay as aliases until the compatibility window ends.
- Tests: every transition allow and deny, guard trigger enforcement, revision apply and reject, price history.

## S3.2 Automated checks

- `modules/listings/checks/*`: one file per check (`required-fields`, `text-policy`, `duplicate-photos`, `duplicate-listing`, `price-sanity`, `image-quality`). Each returns `{status, details}`. The results are written to `listing_moderation_checks`.
- pHash computed on media upload (job queue, `apps/api/src/jobs`) and stored in `listing_media.phash`.
- Banned-word and pattern lists live in `system_configuration` (en + am).
- Auto-publish eligibility function plus the spot-check sampler.
- Tests: a fixture per check, and the eligibility truth table.

## S3.3 Moderation queue (admin)

- `/admin/moderation/listings`: tabs Pending / Spot-check / Rejected / Removed. Each row shows the check badges (pass/warn/fail), lister trust badges and the age in queue.
- Detail view: a gallery with duplicate-photo matches side by side, the check details, the lister's history, and the actions Approve, Reject (reason code + note), Remove and Suspend user.
- `/admin/moderation/reports`: the existing listing reports, re-skinned and linked to the listing detail (R9).
- Notifications: `listing.approved`, `listing.rejected` (with reason and a link to fix), `listing.removed`.

## S3.4 Verification and badges

- `modules/identity/verification.ts`: submit, review (approve/reject), revoke, expiry. Phone verification is recorded automatically on a successful OTP (hook in the Better Auth phone plugin).
- Uploads: presigned PUT to the private bucket `verifications/<profile>/…`. `storageObjectExists` is checked before review (fail-closed).
- `/admin/verifications` queue (moderator): document viewer (presigned GET), name match against the profile or agency, approve/reject/revoke.
- `modules/identity/badges.ts` (spec §5) plus the SQL view `profile_badges`. Badges added to `mobile_listings` and the listing detail reads.
- Badge UI components: `TrustBadge` and `StatusBadge` in `packages/ui-web` (portal) and `marketplace-app/src/components/badges/`. Visually distinct, with tooltip copy explaining what each one means ("ID checked by Gezalink", "Business license checked by Gezalink").
- `badge-refresh` cron (responds-quickly is a placeholder until messaging lands in Stage 5; member-since works now).
- `verification-expiry` cron: business-license renewal reminders at T-30 and T-7, and auto-revocation at expiry.
- Test: no `is_verified`-style column exists (schema scan). Revoking a verification removes the badge from reads in the same transaction.

## S3.5 Lister experience: web

- `(member)/dashboard` replaces `/owner` (which redirects): overview (counts per status, slots expiring soon, items that need attention), My listings (table with status chips, filters and bulk pause/renew), and Create/Edit.
- **Listing wizard** (7 steps, autosaved drafts): 1 Purpose & type → 2 Location (sub-city, neighborhood, map pin with an "approximate on public map" note) → 3 Details (beds, baths, area, floor, furnishing, construction status) → 4 Amenities → 5 Photos & video (drag order, cover, quality hints) → 6 Price & availability (negotiable, available-from) → 7 Review (live check results, then submit).
- "Become an agency" flow: business details, then a prompt for license verification.
- Agency public page `/agencies/[slug]` and individual lister page `/users/[id]`, both with badges and active listings. SEO: `Organization` / `RealEstateAgent` JSON-LD for agencies.

## S3.6 Lister experience: mobile

- `marketplace-app`: the `owner/*` screens become a "My listings" area in the Account tab. The same 7-step wizard (shared zod contract validation), status chips, pause/renew/close actions, verification submit screens (ID, license) with camera capture.
- Phone-verification gate before submit, reusing the `(auth)/verify-otp` screen.

## Stage 3 exit gate

- [ ] End to end on staging: verify phone → create → submit → auto-check → moderator approve → visible in search with badges → pause/resume → close as Rented.
- [ ] Auto-publish path tested for a Verified Owner. Spot-check sampling observed.
- [ ] ID and license verification approve/revoke round trip changes badges immediately on web and mobile.
- [ ] Flags `v2_listing_wizard`, `v2_moderation` and `v2_verification` on in production. `billing_enforce` is still false.
- [ ] `stage_3_status.md`, Amharic review sheet updated.
