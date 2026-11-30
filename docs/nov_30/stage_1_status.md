# Stage 1 status

## S1.1 Hide removed surfaces behind flags

**Shipped**

| Layer | What |
|---|---|
| Portal admin | `lib/sidebar-nav.ts` lists only the kept routes (dashboard, listings, listing-reports, users, geography, settings, system-config, audit, notifications). `lib/route-rules.ts` lost every rule for a removed route and gained `REMOVED_ADMIN_PREFIXES` / `isRemovedAdminRoute()` (inventory §2, plus the sidebar-only `activity` and `pending-deals`). `src/middleware.ts` answers a removed route with a real 404 (rewrite to the marketplace catch-all, which calls `notFound()`) for every role, after the session check and before `ROUTE_RULES`. |
| Portal admin pages | The dashboard no longer redirects `advisor` / `intake_agent` to removed routes and shows only the listing and verification cards. Links into removed routes were removed from `CityAdminSection`, the settings hub (Commission Settings), `SystemConfigForm`, listing detail (requirements card) and user detail (advisor requirements card). |
| Portal public | `next.config.ts` redirects: `/discounts` → `/listings?sort=price_reduced` (301), `/offer-confirm/*` → `/listings`, `/account/requests` → `/account`. Header and footer "Deals" links, the discounts strip item, the find-me buttons (listings page, empty state, saved searches), the account "Requests" nav and card, the discount countdowns and the negotiation signal are gone. |
| Scheduler | `advisor-backfill`, `fomo-closeout`, `inquiry-expiry`, `lease-renewal`, `requirement-expiry` and `reserve-expiry` are off the schedule (`DISABLED_JOB_NAMES`); `apps/api` still serves them. `schedule.test.ts` requires scheduled + disabled = what `apps/api` serves. |
| marketplace-app | Removed the home viewing and discounts banners, the account menu rows for requests, appointments and discounts, the saved-search find-me button and sheet, the "have us find it" option in the save-search sheet, and the "Talk to GezaLink" inquiry sheet (call, WhatsApp, Telegram, schedule viewing) on managed listings. `/requests`, `/appointments` and `/discounts` are no longer known deep-link routes, so a push pointing at one is dropped. |
| Tests | `route-rules.test.ts` and `sidebar-nav.test.ts` rewritten: per role, the sidebar shows only kept routes, none of them removed; every removed prefix is a 404; the scheduler parity test; the deep-link test. |

**Exit check:** the sidebar smoke test runs for each of the six v1 portal roles.

### Deviations from the plan

- **Hiding is unconditional, not behind a `v2_*` flag.** The seeded flags switch v2 features on; there is no "show the legacy surface" flag, and a flag that is off by default cannot hide anything until someone turns it on. The screens are hidden by removing their entry points (and the deep-link entries), so a rollback is a new app or portal build. Adding a rollback flag would need a migration; say if you want one.
- **`sort=price_reduced` does not exist yet.** The `/discounts` redirect targets the URL the plan names, but the listings page ignores an unknown sort value, so it lands on the default order until Stage 3 adds the sort.
- **Removed routes return 404 from the middleware**, not from each page, so the page files stay in the tree untouched until S1.3 deletes them. Pages that were only reachable through a removed route (`/account/requests`, `/offer-confirm/[token]`, `/discounts`) are unreachable through the redirects.
- **Left visible on purpose:** the member `/offers` and `/appointments` pages and the mobile offer flow and `owner/offers` (not on the S1.1 list; replaced in Stage 5), and the price-drop display itself (struck price, `deal_price`).
- **min_supported_version is not raised.** That waits for the app update to reach 80% adoption (S0.6 `endpoint_called` data), after which S1.4 can delete the hidden mobile screens.

### Open

- Ship the marketplace-app update as `X.Y`, then raise `MOBILE_MIN_VERSION_MARKETPLACE`.
- i18n keys for the hidden surfaces are still in `en.json` / `am.json` and `src/i18n/messages.ts`; S1.3 / S1.4 remove them.
