# Stage 1: decommission operations, the brokerage workflow and partner-app

Goal: no user can reach a removed feature. The code for removed features is deleted. Roles are collapsed **in code** to admin/moderator/finance/user; the database enum changes in Stage 2. Release **R-A**.

The inventory is `../spec/removal-inventory.md`. The ordering matters: hide first (S1.1), sunset the client (S1.2), then delete from the top of the stack down (S1.3 → S1.5), and do roles last (S1.6), because roles reference everything above.

## S1.1 Hide removed surfaces behind flags

- Portal admin: `sidebar-nav.ts` and `ROUTE_RULES` stop listing the routes marked "Delete" in inventory §2. A direct hit on one returns `notFound()`.
- Portal public: hide find-me, guest offer, discounts and requests entry points. `/discounts` and `/offer-confirm` redirect.
- marketplace-app: under `v2_*` flags, hide the requests, appointments, discounts, find-me and inquiry entry points. Ship it as an app update (version `X.Y`), then raise `min_supported_version` to it once adoption is above 80% (from S0.6 data).
- The schedulers for the crons being removed are turned **off** in `apps/scheduler` (removed from the schedule, code still present): `advisor-backfill`, `fomo-closeout`, `inquiry-expiry`, `lease-renewal`, `requirement-expiry`, `reserve-expiry`.

Exit: a smoke test as each v1 role shows only the kept routes.

## S1.2 Sunset partner-app

- A final partner-app release: a single screen with the moved message and deep links (iOS/Android), plus a `v1_partner_sunset_notice` email and SMS to the 2 brokers telling them how to sign into the main app (their Better Auth accounts are the same).
- apps/api: partner-only RPCs (inventory §5, "Delete (broker and partner)") return `410 gone_upgrade_required`.
- Delete `partner-app/`, `.github/workflows/partner-ci.yml` and the partner references in `packages/api-client` (`file:` consumers, docs). Update CLAUDE.md's repo overview.
- Store: unpublish after 30 days.

## S1.3 Delete portal admin and public code

- Delete the routes, components and lib files listed in inventory §2–3. Update `sidebar-nav.test.ts` and `route-rules.test.ts`.
- Remove the now-unused message keys from `en.json` / `am.json` (script: find keys with no reference, then review).
- Keep `/admin` working with: dashboard (temporary), listings, listing-reports, users, geography, settings, system-config, audit, notifications.

## S1.4 Delete `packages/api` workflow code

- Delete `domain/*`, `actions/*`, the root files and `public/*` listed in inventory §4. Delete the six cron files and their `apps/api` job registrations.
- Remove their tests. **Keep** the tests for anything that stays (search, map, media, storage, listing-visibility).
- Rewire the kept modules that imported deleted code: `notifications.ts` (offer and showing templates), `dashboard.ts`, `users.ts`, `listings.ts`.
- marketplace-app: delete the hidden screens and libs (inventory §1) **only after** the min-version bump from S1.1 is live.

## S1.5 Reduce `apps/api`

- Remove the deleted RPC entries from `rpc/http-map.ts`, then run `pnpm generate:api`.
- Entries in the "compatibility window" group stay mapped. Their SQL still exists until Stage 2. Stage 2 replaces them with 410 stubs.
- `realtime/authorize.ts`: drop the requirement and verification topics that belonged to staff queues.

## S1.6 Roles in code

- `core/permissions.ts`: replace `PERMISSION_MATRIX` with the v2 matrix (`../spec/roles-and-permissions.md` §3). Map the v1 enum values at read time with `toV2Role()` so this works **before** the Stage 2 enum migration: super_admin → admin, city_admin → moderator, city_finance → finance, everything else → user.
- `apps/portal/lib/route-rules.ts`: the v2 route table (§4 of the spec).
- `packages/auth/src/two-factor-policy.ts`: 2FA required for admin, finance and moderator.
- Rewrite `docs/architecture/permission-matrix.md` and keep `permissions-doc-parity.test.ts` green.
- Allow and deny tests for every key.

## Stage 1 exit gate (`verify-v2-stage.sh 1`)

- [ ] `partner-app/` gone; CI has no partner job.
- [ ] Admin console shows only kept routes for each of the 4 roles. Removed routes return 404.
- [ ] `grep` finds no imports of deleted modules. `pnpm type-check`, lint and tests are green.
- [ ] Removed crons are absent from the scheduler.
- [ ] marketplace-app with the new min version has no removed entry points.
- [ ] `stage_1_status.md` written. CLAUDE.md role-hierarchy section updated.
