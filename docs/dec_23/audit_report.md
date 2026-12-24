# Audit: member pages, listing creation and billing, web and app (2026-12-23)

**Question asked:** adding a listing on the web does not work, and account pages such as My plan and Invoices do not work. Are they needed, what else is broken, and does the app have the same pages?

## Answer

1. **Nothing had to be rebuilt.** Create listing, My plan, Invoices, Pricing, Offers and Viewings are all built. They are switched off by feature flags, and the menus link to them anyway.
2. **Add listing on the web is needed now.** With its flag on it works from the first step to "Submitted". It is the only way a member could publish today, because the app is in no store.
3. **My plan and Invoices are needed only once something is on sale.** Nothing is: 30 products have no price and all three plans have no terms. Their sidebar links are now hidden until billing is switched on (done, see ACC-01).
4. **A separate bug affects every account page on a phone:** the page is wider than the screen and text runs off the right edge (ACC-02).
5. **The app has Plan, Invoices, order payment, boosts, verification and the listing wizard.** It lacks an orders list (so does the web), the "billed to" form and agency images.

The plan is in [implementation_plan](implementation_plan/README.md).

## How it was checked

- The portal was run locally against a throwaway copy of the local database (since deleted), first with the flags as they are, then with them on. A signed-in seeded lister opened 19 member and pricing pages at 1366 px; eight of them were also opened in Amharic at 390 px.
- Two journeys were driven in a real browser: the listing wizard to submission, and plan purchase, receipt, invoice.
- In that copy only, plans were given made-up prices. Finance's confirmation was made by calling its database function (`_move_order`) as a Finance user, not through the admin screen.
- **The app was audited by reading its code.** It was not run on a device.
- **Production was not touched.** Its flag values come from `docs/dec_13/release_runbook.md` F.8 and F.13, and match the local database.

## Page by page

Flags on today: `v2_messaging`, `v2_phone_reveal` (and `v2_imports` locally). Off: `v2_listing_wizard`, `v2_billing`, `v2_subscriptions`, `v2_boosts`, `v2_offers`, `v2_viewings`, `v2_verification`, `v2_smart_search`.

| Web page | Today | With its flag on | Needed? | App |
|---|---|---|---|---|
| `/dashboard/listings/new`, `/[id]/edit` | "Listing on the web is coming soon", use the app | Works, submitted to review | **Yes, now** | Has it, not behind the flag |
| `/dashboard` (My listings) | Works | Works | Yes | Has it |
| `/dashboard/plan` | 404 | Works | When billing opens | Has it |
| `/dashboard/invoices` | 404 | Works, PDFs in en and am | When billing opens | Has it, without "billed to" |
| `/pricing` | 404 | Works; unpriced it says "Plans are not on sale yet" | When billing opens | Part of the plan screen |
| `/dashboard/orders/[id]` | Reachable only from a link | Works, receipt accepted | When billing opens | Has it |
| `/dashboard/orders` (list) | Does not exist | Does not exist | **Yes, before billing** | Missing too |
| `/offers`, `/offers/received` | 404 | Load, empty state only | Owner's launch choice | Has it |
| `/viewings`, `/viewings/received` | 404 | Load, empty state only | Owner's launch choice | Has it |
| Verification upload (ID, licence) | Does not exist | Does not exist | Before `v2_verification` | Has it |
| Verify a phone on an existing account | Does not exist | Does not exist | **Yes, now** | Has it |
| `/dashboard/analytics` | Works | Works | Yes | A card per listing |
| `/become-agency` | Works, scrolls sideways | Same | Yes | Has it, without logo and cover |
| `/account`, profile, notification settings, inbox, notifications, saved homes, saved searches | Work | Work | Yes | Has them |

## Findings

P1 stops a member or misleads every member. P2 is a clear defect or a blocker for the next switch-on. P3 is minor.

### Web

| ID | Sev | Finding | Evidence | Phase |
|---|---|---|---|---|
| BIZ-01 (carried) | P1 | No member can publish on the web. "Create a listing" and every "Edit" end at a page that sends people to an app they cannot download. | [screenshot](evidence/create-listing-flag-off.png); `lib/site-config.ts` `APP_STORE_LINKS` both null | 2 |
| ACC-01 | P1 | The sidebar showed My plan and Invoices while their pages answer 404. **Fixed in the working tree, not committed.** | `account-nav.tsx`, `(member)/layout.tsx` | 1 |
| ACC-02 | P1 | Every page with the account sidebar overflows below 1024 px: 849 px too wide at 390 px today, 1,585 px with all flags on. Cause: the `aside` is a grid item that will not shrink below its menu. Setting `min-width: 0` on it brought the overflow to 0. | [screenshot](evidence/member-page-390px-overflow.png); `(member)/layout.tsx` | 1 |
| WEB-01 (carried) | P1 | A phone cannot be verified on an existing web account. Since migration `20261230100000` a verified email is enough to submit a listing, so this blocks only people with neither, and the Call and WhatsApp contact options. | profile page tells the member to use the app | 2 |
| ACC-03 | P2 | The Overview page always shows cards for My offers and My viewings, both 404 today. It has no card for My listings. | `(member)/account/page.tsx` | 1 |
| ACC-04 | P2 | `/pricing` is linked from the footer, three help topics, the analytics upsell and the sitemap while it answers 404. | `site-footer.tsx:86`, `lib/help.ts`, `analytics-view.tsx:94`, `sitemap.ts:33` | 1 |
| ACC-05 | P2 | `/become-agency` is 567 px too wide on a laptop. The hidden file inputs keep `w-full`. Setting them to 1 px wide brought it to 0. | `agency-form.tsx:45` | 1 |
| ACC-06 | P2 | "Boost" is offered on every live listing while boosts are off. The sheet opens and describes products nobody can buy. The app does the same. | `listings-table.tsx:45`; `listing-status.ts:31` | 1, 5 |
| PAY-01 (carried) | P2 | No orders list, so someone who leaves a boost order cannot find it again, and buying again opens a second order. | `boosts.ts` `openBoostOrder`; `listMyOrders` has no caller in either client | 4 |
| WEB-02 (carried) | P2 | No ID or licence upload on the web. The dashboard says to submit "in the Gezalink app", where the screen is off too. Verification notices open the profile page, which shows nothing about the decision. | `messages/en.json` `dashboard.account`; `notification-links.json` | 3 |
| ACC-07 | P3 | The "Ends" column prints a raw timestamp (`2027-02-03T11:48:15.103Z`). `formatShortDate` expects a date without a time. | `lib/utils.ts:41`, `listings-table.tsx:204` | 1 |
| ACC-08 | P3 | A plan order is headed "Pay for your posting". | [screenshot](evidence/plan-order-page.png); `payment-view.tsx` | 4 |
| ACC-09 | P3 | My plan and Pricing mention a posting fee while posting is free. | `plan.none.body`, `pricing.*` | 4 |
| ACC-10 | P3 | With all flags on the sidebar is a flat list of 15 links. | `account-nav.tsx` | 4 |
| QA-6 (carried) | P3 | Signing in by phone with wrong details says "Password must be at least 8 characters". | `public/auth-core.ts` | 1 |

### App

| ID | Sev | Finding | Evidence | Phase |
|---|---|---|---|---|
| APP-01 | P2 | The Plan row checks only `v2_subscriptions`; the web and the server also need `v2_billing`. If only the first is on, the app shows plans it cannot sell. With billing off, the Invoices screen says "no invoices" instead of "not available". | `(tabs)/account.tsx:107`, `plan.tsx:47`, `invoices.tsx` | 5 |
| APP-02 | P2 | No orders list (same as PAY-01). | `deep-link.ts` notes it | 5 |
| APP-03 | P2 | "Billed to" (name, TIN, address) can be set only on the web. The API has no endpoint for it. | no `getBillingDetails` contract | 5 |
| APP-04 | P3 | Agency logo and cover cannot be uploaded in the app. | stage 6 parity row 25 | 5 |
| APP-05 | P3 | English text is hard-coded on the Account tab (Saved searches, Notifications, Sign out and others), Home and About, so Amharic users see English. | `(tabs)/account.tsx`, `(tabs)/index.tsx`, `about.tsx` | 5 |
| APP-06 | P2 | Search did not open on the test build of 20 December. The source has a fix (`0a26494`) that no build contains yet. | `qa-artifacts/REPORT-2026-12-22.md` B1 | 5 |

### Blockers for switching billing on

| ID | Finding |
|---|---|
| BILL-01 | No prices and no plan terms are set (decision Q1), so there is nothing to buy. |
| BILL-02 | The three company bank accounts hold placeholder numbers (`1000000000000` and similar) in the local database. **Check production**: a buyer is told to transfer money to these. |
| BILL-03 | The Stage 4 exit gate is still "not passed" (`docs/nov_30/stage_4_status.md`). Its blocking defect was fixed and checked on staging. |

### Local setup

ENV-01: the local database's login keys were encrypted with another secret, so after sign-in `/api/auth/get-session` answers 500 and account pages bounce to the home page. In the copy, emptying `ba_jwks` fixed it (new keys are made on the next request). If you see this locally, do it in the **local** database only.

## What works

- **Wizard:** seven steps, three photos uploaded without losing the step (the bug found on 22 December is fixed), checks shown, "Submitted. A moderator will review it". No browser errors.
- **Plan purchase:** pricing, order with reference and accounts, receipt upload, confirmation, active plan, invoice `GZ-INV-2026-000001` with English and Amharic PDFs.
- **Portal tests:** 885 pass, type-check passes.

## Decisions: keep, hide or skip

| Item | Decision | Why |
|---|---|---|
| Create listing on the web | Keep, switch on after phase 2 | The marketplace has no other self-serve supply |
| My plan, Invoices, Pricing | Keep the code, hide the links | Finished and working; nothing to sell yet |
| Orders list | Add | Money is involved and people lose the page |
| Phone and document verification on the web | Add | The app cannot be downloaded |
| Agency directory in the app | Skip | The lister card already opens the web page |
| Bulk actions and full analytics in the app | Skip | Every action exists per listing; stage 6 made this choice |

## Not checked

- The app on a device, and the live values in production.
- Offers and viewings beyond their empty pages, and boost purchase.
- The posting fee with `billing_enforce` on, and the Finance screens in the browser.
- Real email, SMS and file storage (local stand-ins were used).
