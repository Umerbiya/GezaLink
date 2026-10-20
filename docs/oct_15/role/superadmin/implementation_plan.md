# Super Admin — implementation plan (2026-10-15)

Derived from `audit.md`. Ordered so each phase ships independently. Paths are relative to `apps/portal` unless noted.

## Decisions needed first

| ID | Decision | Recommendation |
|---|---|---|
| D1 | Narrow super_admin CRM writes to oversight/intervention (audit §4)? | Yes. Phase 5. |
| D2 | Hide finance Adjustments/Reconciliation/Commissions from super_admin nav? | Yes (routes stay). |
| D3 | `city_admin` and System Config: allow the call-center-contact fields (match page+action) or lock to super_admin (match route rule)? | Lock to super_admin; city_admin gets no config page. Simpler. If they need it, add a dedicated route. |
| D4 | Mandatory 2FA for super_admin even when `REQUIRE_2FA` is off? | Yes. |
| D5 | Remove Customers from super_admin nav? | Yes. |

## Phase 1 — Fix breakage (small, do now)

1. `lib/sidebar-nav.ts`: delete `Activity` and `Pending Deals` entries (all roles; no page exists). If an activity feed is wanted
   later, build the page first.
2. `lib/sidebar-nav.test.ts`: add a test that every `href` returned by `buildNavSections` resolves to an existing
   `src/app/[locale]/admin/**/page.tsx` (build the path set with a glob/`fs` walk). This is the regression guard for B1–B3.
3. `system-config/page.tsx`: redirect unauthorized to `/admin/unauthorized`; apply D3 (restrict page + `updateSystemConfig`'s
   `canEditIntake` to super_admin, or add `city_admin` to the route rule).
4. `reports/page.tsx` / `notifications/page.tsx` vs nav (B6): make nav `allowedRoles` match what the page admits
   (remove `city_finance` from Reports; remove intake/advisor/subcity/finance from Notification Log) — or widen the pages. Prefer
   narrowing nav; the log is an admin tool.
5. Add allow/deny cases to `lib/route-rules.test.ts` if any rule changes.

**Exit:** `pnpm --filter @Gezalink/portal test` green; no nav link 404s.

## Phase 2 — Sidebar restructure (super_admin)

Edit `buildNavSections` in `lib/sidebar-nav.ts`:

- Remove `super_admin` from: Intake Dashboard, Lister Verification, Customers (Marketplace), Schedule, Activity, Commissions,
  Adjustments, Reconciliation, Requirement Funnel, Intake Performance, Settings (sidebar), Commission Overrides (merged).
- Delete the "Intake" section for super_admin (it keeps `intake_agent` entries). Keep `Intake Settings` href in the file only if
  needed for the System Config tab.
- Regroup: Marketplace (Listings, Brokers, Requirements, Offers, Showings, Disputes, Reservation Conflicts), **Money**
  (Transactions, Verifications, Payouts, Agreement Codes, Lease Contracts) replacing "Finance" for super_admin; System as in audit §6.
- **Add** `Reservation Conflicts` (`/admin/reservation-conflicts`, icon `AlertTriangle`).
- Rename: `Administrators` → `Staff`; `Notifications` → `Notification Log`; `Commission Rules` → `Commission`.
- Give distinct icons (Brokers, Transactions/Payouts, Verifications).
- `components/layout/Sidebar.tsx`: add a footer menu with "Account settings" (`/admin/settings/account`) and Sign out; keep the
  role label. Other roles keep their existing `Settings` entry unless they also use the footer (do it for all roles for
  consistency — then remove the `Settings` nav item for everyone).
- Update the three super_admin assertions in `sidebar-nav.test.ts` (it asserts Showings and Schedule entries — Schedule is removed;
  update that test, don't weaken the others).

**Exit:** `visibleNavSections('super_admin')` yields 21 items in 5 sections; other roles' menus unchanged except the Settings move.
Manually click every link as super_admin (browser pass — not yet done).

## Phase 3 — Fold sub-pages into tabs

- `components/listings/ListingTabs.tsx`: add **Reports** tab → `/admin/listing-reports` (route rule already admits super/city/subcity).
- `commission/rules` and `commission/proposals`: add a shared `CommissionTabs` (Rules · Override Requests); point the nav item at
  `/admin/commission/rules`. Note `/admin/commission/proposals` admits city_admin — keep the rule, hide the Rules tab for them.
- `system-config`: replace the two header buttons with a tab bar (Platform · Boost Pricing · Payment Accounts · **Intake** →
  `/admin/intake/settings`). Keep the intake route and its super_admin-only rule.
- `settings/page.tsx`: for super_admin, drop the three cards that duplicate System Config; keep Account.
- Fix the active-link logic if tab hrefs sit under nav hrefs (longest-prefix rule in `Sidebar.tsx` already handles this).

## Phase 4 — Dashboard rebuild for super_admin

`admin/page.tsx` + `packages/api/src/dashboard.ts` (new `getSuperAdminDashboard`, analogous to `getCityAdminDashboard`):

1. Make every tile a link: listings → `/admin/listings`, verifications → `/admin/users?verification=pending` or the relevant queue,
   payouts → `/admin/payouts`, deals → `/admin/transactions`, disputes → `/admin/disputes`, intake SLA → `/admin/reports/intake`,
   renewals → `/admin/lease-contracts`.
2. Add tiles: Open Reservation Conflicts, Blocked/Revoked staff, Pending Verifications (deal), Pending Commission Override requests.
3. "Needs attention" list ordered by age (conflicts, SLA breaches, stale payouts, open disputes).
4. Per-city rollup table (listings, open requirements, closed deals MTD, pending payouts) — one grouped query, not N+1.
5. Read through the same scope helpers used today; super_admin is unscoped by design. Add a test that the tile counts equal the
   linked list's filter (the file already promises this for requirements).

## Phase 5 — Permission narrowing (needs D1)

`packages/api/src/domain/permissions.ts`:

- Change super_admin cells to `NO` (or `note(NO, 'oversight only')`) for: `customer.create/find/update`, `requirement.create/qualify/activate/assign`
  (keep `reassign`, `cancel`, `merge`), `shortlist.write`, `activity.log`, `follow_up.schedule/complete`, `showing.book`,
  `offer.property_side_respond`, `offer.outreach_log/nudge`, `offer.ghost_call/resolve_off_platform`, `lister_task.resolve`, `inquiry.handle`.
- Keep: `customer.set_status/merge`, `requirement.reassign/cancel/merge/move_listing`, `showing.assign_executor/reschedule/cancel/flag_bypass`,
  `reservation_conflict.resolve`, `agreement_code.*`, `deal.verify/reject/finance` (override), `deal.close` (support).
- For each changed row: one deny test for `super_admin`, and confirm the allow tests for the remaining roles still pass.
- Check `packages/api/src/actions/*` and `apps/api` routes for places that call the SQL core directly with a role check of their
  own, and the `SECURITY DEFINER` functions' own role lists in `infra/postgres/extracted/` — the matrix is not the only enforcement.
- Update `docs/architecture/workflow.md` §5 (it is the canonical matrix) — it is currently deleted in the working tree, so
  restore it from git **by copying out of `git show`, not `git checkout`** (dirty tree).

## Phase 6 — Security and operability additions

1. **2FA (D4):** enforce for `super_admin` in the login path regardless of `REQUIRE_2FA`; add a "2FA status" column to Staff.
2. **System Config safety:** show `updated_by/updated_at`; require a confirm dialog for commission %, anti-leakage threshold and
   boost cap; write an audit row for each change. Verify `updateSystemConfig` and commission-rule mutations currently write audit
   entries; add them where missing.
3. **Platform health page** (new, super_admin only; `/admin/system-health`, route rule + nav entry under System): last run, last
   status and duration for each cron job. Needs a durable record — the advisory-lock wrapper in `apps/api/src/routes/internal/index.ts`
   would write one row per run to a small `job_runs` table (migration). Also show notification retry backlog size and R2/Redis
   reachability. Scope this separately; it is the only item that needs a migration.
4. **Active sessions** list with revoke on Staff detail (Better Auth session table) — optional, after 2FA.

## Phase 7 — Cleanup

- Move nav labels into `next-intl` messages (`en`/`am`) so the sidebar localizes.
- Delete orphan/duplicate pieces once unused: Settings hub cards for super_admin, `commission/page.tsx` redirect if nothing links it.
- Update `CLAUDE.md`'s role section only if Phase 5 ships.

## Verification

- `pnpm --filter @Gezalink/portal test` and `pnpm --filter @Gezalink/api test`.
- `pnpm type-check`, `pnpm lint`.
- New nav "page exists" test passes; route-rules tests cover every changed rule.
- Manual pass as super_admin (and one spot-check each as city_admin, city_finance, intake_agent, advisor for the Settings move and
  the Reports/Notifications changes): every sidebar link loads, no redirect loops.

## Risks

- Removing items advertises less but does not revoke access; anyone relying on bookmarks still works. Intended.
- Phase 5 can break mobile/portal flows that super_admin currently uses as support. Ship behind a review of recent audit-log
  usage by super_admin before changing cells.
- Working tree has extensive uncommitted changes (including deleted docs); make edits on top of it without checkout/reset.
