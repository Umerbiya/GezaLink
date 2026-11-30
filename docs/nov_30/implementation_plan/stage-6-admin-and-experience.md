# Stage 6: admin console completion and product polish

Goal: the admin console is complete and coherent for the 3 staff roles, and the web and mobile apps look and feel like one professional product.

## S6.1 Admin console shell and dashboard

- New admin IA (route rules from `../spec/roles-and-permissions.md` §4): Dashboard · Moderation (Listings, Reports) · Verifications · Payments (Queue, Orders, Invoices, Revenue) · Catalog (Prices, Plans, Bank accounts) · Users · Staff · Locations · Settings · Flags · Audit.
- Role-aware dashboard tiles: queue depths and SLA breaches (moderation, verification, payments), today's revenue, new listings and users, active boosts and subscriptions, conversion funnel (draft → paid → live).
- `/admin/flags` UI (replaces the temporary SQL from S0.2). Audit-logged.
- `/admin/settings`: grouped `system_configuration` editor (billing, moderation, offers, rate limits, badges), with validation and version history.

## S6.2 Users and staff

- `/admin/users`: search, filter by role, account type, status, badge or plan. Detail view: profile, verifications, listings, orders, subscriptions, entitlements (grant), reports against the user, suspend/reinstate (with a reason, notifies the user), audit trail.
- `/admin/staff` (admin only): invite staff by email (Better Auth invite), assign a role, revoke (deny-list immediately). Enforce 2FA.
- Runbook `docs/ops/moderation.md`: rejection guidelines, scam patterns, escalation, verification document standards.

## S6.3 Public web UX pass

- Home: a search-first hero, Featured carousel, city tiles, "Recently reduced", trust explainer ("What the badges mean").
- Search results: Premium strip, a consistent card (cover, price, key facts, badges, favorite), sticky filters, map/list toggle, "Save search" with alert frequency.
- Listing detail: gallery, key facts grid, description, amenities, map (obfuscated until a viewing is confirmed), a lister card with badges and "Responds quickly", sticky CTA bar, similar listings, report link.
- Pricing page, agency directory (`/agencies`), help center pages (posting, payments, safety tips), terms and privacy updated for paid services and messaging.
- Accessibility: keyboard paths, focus states, contrast, `aria-live` for chat. Lighthouse budgets in `lighthouse.yml` updated for the new pages.

## S6.4 Mobile UX pass

- Tab structure: Home · Search · Inbox · Favorites · Account (with My listings, Plan & billing, Verifications, Settings).
- Parity check against the web for every v2 flow (checklist in `stage_6_status.md`).
- Onboarding: "I'm looking" / "I'm listing" / "I'm an agency", leading into the right first screen.
- Deep links for all notification templates (`lib/deep-link.ts` rewritten and tested).

## S6.5 i18n and copy

- Close the key gaps between en and am (parity test). Native-speaker review of every new string (`../amharic_review.md`).
- Run the copy guideline lint: no exclamation marks or emoji in `notifications.*`, and the word "verified" only allowed under `badges.trust.*`.

## S6.6 SEO

- City × purpose × type landing pages (`/addis-ababa/apartments-for-rent`) built from the location data, with Featured slots.
- Sitemap includes active listings, agencies and landing pages. Listing JSON-LD (`Offer`, `Residence`). Canonical tags for paused or closed listings (closed listings stay up 30 days with a "No longer available" note and similar listings, then return 410).

## Stage 6 exit gate

- [ ] Each staff role completes its runbook tasks without SQL.
- [ ] en/am parity at 100%. The Amharic review sheet is signed off.
- [ ] Lighthouse budgets pass. An accessibility check of the main flows is done.
- [ ] Mobile and web parity checklist complete.
