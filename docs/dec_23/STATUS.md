# dec-23 status

Edited by hand. The agent doing a phase updates it in the same commit as the work.

⬜ not started · 🟡 in progress · ⛔ blocked · ✅ done

**Phases done: 3 / 6. Tasks done: 27 / 31.** Next: phase 6 (owner: prices, plan terms, bank accounts); the owner checks phases 2 and 3 on a phone.

| Phase | Status | Tasks | Waiting on | Completed |
|---|---|---|---|---|
| [1. Navigation and layout](implementation_plan/phase-1-navigation-and-layout.md) | ✅ | 7/7 | | 2026-12-23 |
| [2. Add listing on the web](implementation_plan/phase-2-add-listing-on-web.md) | ⛔ | 5/5 | owner: register, publish and edit on a phone | |
| [3. Verification on the web](implementation_plan/phase-3-verification-on-web.md) | ⛔ | 4/4 | owner: send an ID, approve it, see the badge | |
| [4. Orders and billing pages](implementation_plan/phase-4-orders-and-billing-pages.md) | ✅ | 5/5 | | 2026-12-24 |
| [5. The app](implementation_plan/phase-5-app-parity.md) | ✅ | 6/6 | closed by the owner; camera recovery not checked on a phone; push needs `google-services.json` | 2026-12-24 |
| [6. Switch billing on](implementation_plan/phase-6-switch-billing-on.md) | ⛔ | 0/4 | prices, plan terms, bank accounts | |

## Tasks

Tick a box only when the work is committed and its tests pass. Add the commit after it, for example `(a1b2c3d)`.

### Phase 1: navigation and layout
- [x] 1.1 Sidebar follows the flags (3363596)
- [x] 1.2 Account pages fit a phone (30027f9)
- [x] 1.3 Overview page cards (674de21)
- [x] 1.4 Pricing links (023796f)
- [x] 1.5 Boost action on the web (9be70c5)
- [x] 1.6 Small fixes: become-agency width, "Ends" date, sign-in message (26eae7a)
- [x] 1.7 Browser test of every account link (f3b4c28)

### Phase 2: add listing on the web
- [x] 2.1 Verify a phone on the web (12fe5c1)
- [x] 2.2 Stop sending people to the app (f6edd44)
- [x] 2.3 Hide the entry points while the flag is off (daa0ae0)
- [x] 2.4 Browser test (12a1fd8)
- [x] 2.5 Release and switch on (released 2026-12-24 from 4225bc1)

### Phase 3: verification on the web
- [x] 3.1 Server actions (509f423)
- [x] 3.2 Page `/account/verification` (f01954c, 4225bc1)
- [x] 3.3 Notification and dashboard links (1e66de2)
- [x] 3.4 Switch on (2026-12-24)

### Phase 4: orders and billing pages
- [x] 4.1 Orders list (d0f83f9)
- [x] 4.2 One open boost order (68c9e2c)
- [x] 4.3 Wording (90a1251)
- [x] 4.4 Sidebar groups (df66092)
- [x] 4.5 Browser test (fcedfa7)

### Phase 5: the app
- [x] 5.1 Flags match the web (bea1906)
- [x] 5.2 Orders list (504cbbe)
- [x] 5.3 "Billed to" details (f8a9e66, d44d3e9)
- [x] 5.4 Agency logo and cover (b1d2d0c)
- [x] 5.5 Amharic text (756dcab)
- [x] 5.6 Build and device check (3516674, 88f0876, 6c87efa, b717f73; camera check skipped by the owner)

### Phase 6: switch billing on
- [ ] 6.1 Prices, plan terms, VAT, refunds, free period decided (**owner**)
- [ ] 6.2 Entered in the admin console (**owner**)
- [ ] 6.3 Stage 4 gate passed on staging
- [ ] 6.4 Flags switched on in order (**owner**)

## Log

Newest first: date, task, what happened, anything that differs from the plan.

- 2026-12-24: owner left the open choices to the agent (production and local data are test data). Chosen: no prices or plan terms entered until charging; VAT stays at the 15% default (registration and TIN unknown); refunds stay as in the plan (Q3); posting worded as free "at the moment", with no end date; free listing length recommended 60 days (Q4), production still 30. Wording updated in en and am and the web analytics plan prompt hidden while plans are off; not committed or deployed. 6.1 stays open for prices and terms. New Amharic to read: `help.pages.payments.{intro,sections.0.body}`, `help.pages.posting.sections.2.body`, `company.{faq7a,faq8a,aboutVerifySubmitBody,terms.feesBody,terms.refundsBody}`. Terms changes are a draft for a lawyer.
- 2026-12-24: flag gaps fixed in the working tree, not committed or deployed: `getPricing`, the boost sheet and the posting-fee list return no prices while their flags are off; the app hides the analytics plan prompt and the boost actions. Production read (read-only): `v2_billing`, `v2_boosts`, `v2_subscriptions` off, `billing_enforce` off, free listing 30 days, no active plan or product, no order. Public wording report: `public_wording_report.md` (nothing rewritten).
- 2026-12-24: 6.1, owner decision: launch as a completely free marketplace. `v2_billing`, `v2_boosts` and `v2_subscriptions` stay off for everyone, set only from Admin, Feature Flags; the owner decides when to switch them on; no code change to disable billing and no new flag. 6.1 stays open: prices, plan terms, VAT, refunds and the free period are not decided yet.
- 2026-12-24: **phase 5 closed on the owner's instruction** to skip the camera check. Not verified on a phone: a camera photo surviving the app restart (b717f73, unit tests only), a full wizard submit with camera photos, the Amharic invoice PDF, the web agency page. Push does not work until `google-services.json` is added and a new build is made. Before an app build is given to users: deploy the API (5.3, 5.4 and the two sign-in fixes, 3516674 and 6c87efa); 6c87efa must go out no later than de212bd.
- 2026-12-24: 5.6 fixes and second device run (test build of 88f0876, same phone, local API). Commits 3516674, 88f0876, 6c87efa, b717f73. **Passed on the phone:** sign-up stays signed in, Search and filters in Amharic, plan order heading, VAT 13.04, payment buttons. Found on this run and fixed (6c87efa, server only): every `get-session` rewrote the session cache cookie, so the app looped until the rate limit signed it out; the hook behind it (de212bd) is not yet in production. Camera: the app now returns to the screen, but React Native drops the camera result on restart, so b717f73 reads the camera's cache file; **not checked on a phone**. **Open:** push (`google-services.json`); Home feed cards still say "Add to favorites" in Amharic (`property-feed-card.tsx` has another session's uncommitted changes); `ETB/mo` on cards stays English. New Amharic to read: `filters.*` added in `plan-messages.ts`, `search.placeholder`, `saveSearch.*`, `card.*`, `orders.titlePlan`, `orders.titleBoost`, `orders.toPlan`, `orders.status.*.body{Plan,Boost}`, month names and relative times in `lib/date.ts`.
- 2026-12-24: 5.6 run on a Samsung SM-A065F (Android 16) with an EAS test build of 756dcab against a local API, throwaway database and local storage (production has no billed-to or agency upload endpoint and billing is off). Not the preview build the plan names; the phone's previous build was reinstalled afterwards. Passed: search opens, plan screen, order, Orders list, receipt from the library, invoice and English PDF, billed-to save, agency logo and cover, tapping an in-app notification. **Failed:** (1) camera photos: Android kills the app while the camera is open and the photo is lost, 2 of 2 tries; the app never calls `ImagePicker.getPendingResultAsync`; (2) push: no `google-services.json`, Firebase does not start, no token is registered; (3) Amharic: the Search screen's placeholder, type chips and card type badges stay English. **Found, not fixed:** phone sign-up in the app signs the user out and loses the name (`/account/set-initial-password` compares the signed bearer token with the stored one and deletes every session); plan orders are headed "Pay for your posting" and say the listing is in review; Invoices shows VAT 13 ETB where the order shows 13.04; dates stay English in Amharic; clipped buttons on the payment screen. Not run: web agency page, Amharic PDF opened on the phone, a full wizard submit.
- 2026-12-24: 5.1 to 5.5 done, not pushed, released or built. Type-check, lint, all workspace tests (api 4376, apps/api 688 with a throwaway database, portal 961), the app's tsc, eslint and 636 tests, and the legacy sweep pass. Nothing was run on a device, emulator or browser. Differs from the plan: 5.4 also fixed the app's agency save clearing the logo, cover and sub-city, and added a size check on save (web and app), since a presigned upload cannot cap the size; 5.2 shows the kind of purchase, not the listing or plan name (the existing endpoint has none); Orders and Invoices rows also show with billing off to anyone who has an order, as on the web. **Found, not fixed:** the app's payment screen says "Pay for your posting" and "your listing is now in review" for boost and plan orders too. 5.3 and 5.4 need the api deployed before a build can use them. New Amharic to read: `invoices.unavailable`, `account.orders*`, `orderList.*`, `billedTo.*`, `planError.{invalid_billing_name,invalid_tin,invalid_address,unsupported_format,file_too_large,upload_failed,library_denied}`, `agency.{logo,cover,image*}`, `account.{signOut*,savedSearches*,notifications*,noName,editProfile,photo,tapToEdit}`.
- 2026-12-24: phase 4 done, not pushed or released. API tests 4365 passed with a database, portal 961, `billing.spec.ts` 6/6 and `verification.spec.ts` 3/3 and `account-links.spec.ts` (all flags on) on a local production build against a throwaway database with local storage, email and SMS. Differs from the plan: the Verification link is in the Account group (phase 3's tasks are all ticked, its row is ⛔ for the owner's phone check); 4.2 also gives back an order whose receipt is submitted or rejected, so a second boost of the same kind waits for the first to be decided; 4.3 also reworded the order status texts and the cancel question. **Found, not fixed:** a member who has never listed has no `account_type`, so choosing any plan is refused with the "Agency plans need an agency profile" message (the browser test sets `individual` first). New Amharic to read: `orders.*`, `account.navOrders`, `account.group*`, `payment.metaTitle`, `payment.heading.*`, `payment.forBoost`, `payment.toPlan`, `payment.toOrders`, `payment.status.{confirmed,rejected}.bodyBoost`, `payment.status.{confirmed,rejected,expired,cancelled}.bodyPlan`, `plan.none.postingFee`, `pricing.subtitlePostingFee`, `pricing.emptyBodyFree`.
- 2026-12-24: 2.5 and 3.4 released by the agent on the owner's delegation. Commit 4225bc1; migrations `20261231100000` to `130000` applied (152 to 156), api and portal rebuilt, SEC-01 closed (9/9), `v2_listing_wizard` and `v2_verification` on for everyone. Dump `/opt/gezalink-backups/pre-addlisting-20261224T054907Z.dump`; rollback tags `gezalink-prod-{api,portal}:pre-addlisting` (the running images of 22 December); replaced files in `deploy-tree-pre-addlisting-20261224T051404Z`. Rehearsed on a copy of production in a local container, not on staging. Put/delete on both storage buckets checked. Differs from the checklist: no single-account trial of the flag. Not checked on production: a real SMS, a signed-in upload, a staff sign-in. Open: `media-reconcile` has not run since 2026-12-22 05:00 (before this release); 8 parked photo jobs; `infra/postgres/extracted/` not re-extracted.
- 2026-12-24: owner delegated the release of phases 2 and 3 (production data is test data). 3.1 to 3.3 done: API tests 4354 passed with a database, portal 933, `verification.spec.ts` 3/3 (submit, approve in the console, badge on the listing), lister spec 10 passed 1 skipped, account links with all flags on. Differs from the plan: one upload request per file (three 8 MB photos exceed the action body limit). New Amharic to read: `verification.*`, `account.navVerification`, `dashboard.account.verify*`, `agencyForm.licence*`.
- 2026-12-24: 2.1 to 2.4 done and green (type-check, lint, all tests, legacy sweep; both lister specs on a local production build, 13 of 13). Phase stays blocked on 2.5 (owner). Differs from the plan: 2.1 also changed `packages/auth` (a phone verified while signed in was never written to `profiles.phone_number`, so Call and WhatsApp could not use it); the email-only submit is tested in `e2e/email-only.spec.ts`; 2.4 needed `v2_messaging` on for that spec and fixed the photo step overflowing at 390 px. New Amharic to read: `phoneVerify.*`, `dashboard.soonTitle`, `dashboard.soonBody`, `ownerApp.desktopHintNoLink`, `verifyPhone` on the contact settings.
- 2026-12-23: identity-proof work committed (de212bd), with the portal fixes phase 2 builds on (cbb8740) and the Playwright setup (983c019). 2.1 is unblocked.
- 2026-12-23: phase 2 not started: the identity-proof work and migrations `20261231120000` and `20261231130000` are uncommitted. 2.5 checklist written: `phase_2_5_release_checklist.md`.
- 2026-12-23: phase 1 done. 1.7 passes on a local production build with today's flags and with all flags on, at 390, 768 and 1366 px, in en and am. Differs from the plan: 1.5 needed one read in `packages/api` (`listMyBoostedListingIds`), so the phase was not portal only; the Playwright setup the 1.7 test needs is still uncommitted. New Amharic to read: `account.cardListingsBody`.
- 2026-12-23: audit and plan written. 1.1 written in the working tree, not committed.
