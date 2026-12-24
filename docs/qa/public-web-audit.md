# GezaLink public web: browser QA audit (2026-12-22)

Branch `v2/overnight-20261130`, production build of the portal plus `apps/api`, run locally against a copy of the seeded database
(`gezalink_qa`) with **all `v2_*` flags on except `v2_smart_search`**. Production has these flags off (as documented on 2026-12-17),
so findings in chat, offers, viewings, phone reveal and the wizard apply when they are turned on. No application code was changed.
Nothing was run against production or a real person.

## Update: fixes applied 2026-12-22 (not committed, not deployed)

The audit below describes the code as found. Since then these are fixed and covered by tests:

| Bug | Root cause | Fix |
|---|---|---|
| 1 phone shown as name | The phone plugin's `getTempName` returned the number; the profile hook copied it. | Neutral `Gezalink User`; names that are phone numbers are refused; migration `20261231120000_v2_phone_names` repairs existing rows. |
| 2 typed name discarded | The hook made the profile first; `completeRegistration` returned early. The app's email sign-up wrote only the auth user; its phone sign-up sent no name. | A typed name replaces a made-up one, never a real one. |
| 3 `/become-agency` crash | Server page called a function from a `'use client'` module. | Moved to `lib/agency.ts`; a failed read shows a message. |
| 4 wizard back to step 1 | `replaceState` moved `/new` to another route; the upload action's refresh remounted the wizard. | The draft id is a `?draft=` query on the same route. A dropped upload now shows an error. |
| new: `09…` numbers could not register | The code was sent to `+251…` and checked against the number as typed. | `verifyOtpAction` normalizes. |
| 8 `pending:<uuid>` as an email member's phone | Sign-up stored a placeholder. | Stores no phone; migration `20261231130000_v2_no_pending_phone`. |

Phone or email alone is enough to register and use the site (a verified email already passed every gate, migration
`20261230100000`); the portal's wording that asked for a phone was corrected. Offering Call or WhatsApp on a listing still needs a phone.

## Executive summary

Browsing, search, filters, listing pages, the map, guest saves, and the chat / offer / viewing flows work. Four things should be
fixed before launch: a phone number can be published as a person's public name (P0), the typed name is discarded at registration
(P1), a new agency cannot be registered (P1), and the listing wizard jumps back to step 1 on the first photo upload (P1).

## Confirmed bugs

| # | Sev | Bug | Reproduce | Likely cause |
|---|---|---|---|---|
| 1 | **P0** | A phone sign-up's number is shown publicly as the lister's name: listing card, `/users/[id]` heading and tab title, visible to guests. It bypasses the phone-reveal gate and is indexable. Also shown to the other party on offers and viewings. | Register by phone, publish a listing, open it signed out. `evidence/phone-name-leak.png` | Bug 2: the profile gets the phone as `full_name`. No seeded profile (0 of 33) is affected. Mobile sign-up not tested. |
| 2 | P1 | The full name typed at web registration (phone or email) is thrown away. Email sign-ups appear as the email's local part. | Register with name "Email Seeker"; the account shows `qa.seeker`. | The auth create hook makes the profile first; `completeRegistration` returns early (`packages/api/src/public/auth.ts`). |
| 3 | P1 | `/become-agency` shows "Something went wrong" for a signed-in user with no agency. | Sign in, open `/en/become-agency`. | The server page calls `emptyAgency()` exported from a `'use client'` module (`components/agency/agency-form.tsx:35`). Confirmed in the server log. |
| 4 | P1 | New listing wizard: the first photo upload returns the lister to step 1. Photos and draft are saved, and stepping forward again works. Reproduced twice. | `/en/dashboard/listings/new`, fill to step 5, choose 3 photos. `evidence/wizard-reset.png` | Likely: `history.replaceState` moves `new` to `[id]/edit` (`wizard.tsx:94`), then the upload action's revalidation remounts the other route. |
| 5 | P2 | After 30 auth calls in 60 s from one IP, `/api/auth/get-session` answers 429 and a signed-in user is shown "Log in" and guest buttons. Normal fast browsing reaches it; users behind one carrier IP share the limit (P1 if that is common). | Browse quickly while signed in. `evidence/429.png` | The auth library's global limit counts session reads. |
| 6 | P2 | Wrong password with a phone login says "Password must be at least 8 characters." | Log in by phone with a wrong password. | `authErrorCode` (`public/auth-core.ts:114`) lacks "invalid phone number or password". |
| 7 | P2 | Cards ignore the chosen cover photo and show the oldest one; the detail page shows the chosen one. | Listing whose primary photo is not the first uploaded. | `public/search.ts` orders card media by `created_at`. 25 seeded listings have a primary that is not the oldest (may include ties). |
| 8 | P2 | `/account` shows `pending:<uuid>` as the phone of an email sign-up. | Register by email, open Account. | Placeholder phone rendered as is. |
| 9 | P2 | Agency page tab title is literally `listerPage.titleAgency · Gezalink` (en, am). | Open any agency page. | Message key missing. |
| 10 | P3 | Raw key / `MISSING_MESSAGE` while loading more results. | Scroll `/en/listings`. | Code reads `common.loadingMore`; the key is `listings.loadingMore`. |
| 11 | P3 | `/discounts` redirects to `?sort=price_reduced`, which is not a supported sort. | Open `/en/discounts`. | |
| 12 | P3 | Searching `%` matches every listing. | `/en/listings?q=%25` | LIKE wildcard not escaped. |
| 13 | P3 | Unknown agencies, users, help pages, landing slugs and paths answer HTTP 200 (with noindex). | `curl -I /en/agencies/nope` | Soft 404. |
| 14 | P3 | Amharic contact page scrolls sideways at 390 and 360 px. | `evidence/m-contact-am.png` | The hours card does not wrap. |
| 15 | P3 | While photo checks are still pending, the review step says "0 photos look like ones on another listing. Use your own photos." | Submit right after uploading (seen with no job runner). | The warn text is used for "not analysed yet". |

## Design improvements and suspected issues

- Account and notification copy still says "enquiries" (v1 wording).
- Map panel search placeholder is cut off; very long unbroken titles truncate to "QA...".
- `/pricing` has no canonical or hreflang; some titles repeat "Gezalink"; `/auth/*` has no noindex.
- Suspected: cards have no fallback when `watermarked_url` is empty (7 legacy rows in the seed).

## Missing functionality

- **"Find Me" does not exist** in the v2 web app (the v1 property-request workflow was removed; `/account/requests` redirects).
- There is no inquiry form on a listing. "Contact agent" is chat plus phone reveal; `/company/contact` only opens mail or WhatsApp.

## What passed

| Area | Verified |
|---|---|
| Discovery | Public routes in en and am; listing states (live, rented, sold, expired, removed, paused, draft); gallery, video, report (stored once). |
| Search | Every filter checked against SQL; sorts return the full set; hero search, tabs, chips, clear, no-result, min above max; map with filters. |
| Auth | Phone and email sign-up with OTP, validation, login, logout, session persistence, cookie flags, protected routes; reset request answers the same for known and unknown email. |
| Saved | Guest save and unsave, persistence, merge into the account at login, saved-search dialog. |
| Contact | Phone reveal (correct number, remaining count), chat send and blank message refused, offer (second open offer refused; accept moves the listing to under offer), viewing request and confirm (exact location and note only for the two parties). |
| Lister | Wizard validation, draft, checks, submit for review (apart from bug 4). |
| Safety | A `<script>` title renders as text and does not run; security headers present. |

## Responsive, localization, accessibility, SEO

- **Responsive** (1440, 1366, 768, 390, 360): no sideways scroll except bug 14 and a 2 px carousel overshoot on the Amharic home at 360. Mobile menu and filter sheet work.
- **Localization**: Amharic pages set `lang`, the switcher keeps path and query, login errors are translated. Gaps: bugs 9 and 10. Amharic form validation was checked only on login.
- **Accessibility** (basic scripted pass, not a WCAG audit): one `h1` per page, images have `alt`, no unnamed visible controls of consequence, a few targets under 24 px. Contrast and screen reader not tested.
- **SEO**: sitemap, robots, JSON-LD, canonicals present; gaps are bugs 9 and 13 and the items above.

## API and frontend/backend notes

- The web app calls services in process (Server Actions); only the live inbox stream uses `apps/api`. It failed with 401 while the API ran without `NODE_ENV=production` (secure cookie name mismatch): a local setup trap, not a product bug.
- Bugs 6, 7, 10 and 11 are frontend and backend disagreeing.

## Not tested

Google sign-in (no safe credentials), password reset completion, notification delivery (no scheduler ran), smart search, payments and
plans beyond page load, verification uploads, editing an existing agency, renewals, real R2 storage, other browsers than Chrome,
real devices, load. Images from the CDN were stubbed because its host does not resolve here.

## Permanent tests

`apps/portal/e2e/` (see its README): 28 pass, 1 skipped on the last run. Confirmed bugs that are cheap to assert are in
`known-bugs.spec.ts` as `test.fail()`, so fixing one turns the run red until the marker is removed. Screenshots, video and
traces are kept on failure. Added: `@playwright/test` dev dependency, `test:e2e` script, `apps/portal/.gitignore`. Not wired into CI.

## Suggested fix order

1. Bugs 1 and 2 together (also repair any profile already named by its phone or `pending:` value).
2. Bugs 3 and 4.
3. Bug 5, then 6 to 9.
4. The P3 items.
