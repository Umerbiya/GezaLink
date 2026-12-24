# Phase 1: navigation and layout

Portal only. No owner decision needed.

## 1.1 Sidebar follows the flags (ACC-01): done, not committed
`AccountNav` hides Invoices unless `v2_billing` is on, and My plan unless `v2_billing` and `v2_subscriptions` are both on. Checked in the browser with billing off, and with billing on but subscriptions off.
- Left: move the filter into a pure function in `apps/portal/lib/` and test it for each flag, so a new link cannot skip it.

## 1.2 Account pages fit a phone (ACC-02)
- Add `min-w-0` to the `aside` in `(member)/layout.tsx`. The menu then scrolls inside itself, as it was meant to.

## 1.3 Overview page (ACC-03)
- Show the Offers and Viewings cards only when their flags are on.
- Add a My listings card.

## 1.4 Pricing links (ACC-04)
- Hide the `/pricing` link in the footer, the help topics, the analytics upsell and the sitemap while plans are off.
- The footer and help pages are cached. Do not read flags in the shared layout, which would make every public page render per request. Ask from a small client component, as `lib/flag-actions.ts` does for the listing page.

## 1.5 Boost action (ACC-06, web)
- Offer Boost only when `v2_billing` and `v2_boosts` are on, or when the listing already has a boost to manage.

## 1.6 Small fixes
- `/become-agency` width (ACC-05): use a plain hidden `<input type="file">` in `agency-form.tsx`; the shared `Input` forces full width.
- "Ends" column (ACC-07): make `formatShortDate` accept a full timestamp as well as a date, and show the Addis Ababa day. Test both.
- Sign-in message (QA-6): map "invalid phone number or password" to `invalid_credentials` in `authErrorCode`.

## 1.7 Regression test
- A Playwright test in `apps/portal/e2e/` that signs in, follows **every** sidebar link and Overview card, and fails on "Page Not Found" or sideways scroll, at 390, 768 and 1366 px.

**Done when** 1.7 passes with today's flags and with all flags on.
