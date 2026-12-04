# Stage 6 status: admin console completion and product polish

Updated as each phase lands. Plan: `implementation_plan/stage-6-admin-and-experience.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

## S6.1 Admin console shell and dashboard

**Built on the S2.5 baseline plus S3.1 to S5.6, not on production.** The migration `20261211100000_v2_admin_console` adds no table and no column: ten SQL functions, each starting with `_require_staff`. It applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 19 migrations).

### Shipped

| Layer | What |
|---|---|
| DB migration | `_flags_admin_list`, `_set_feature_flag` (the one write door; `_flag_audience_ok` checks the audience the way the evaluator reads it), `_flag_history`; `_settings_current`, `_settings_history`, `_settings_save` (copies the WHOLE current row in SQL and overlays the patch; whitelist of 18 editable columns; `no_change`, `unknown_setting`, `reason_required`); `_dash_moderation`, `_dash_payments`, `_dash_platform`, `_dash_monetization`. |
| Shared rules | `@Gezalink/core-sdk/settings`: the registry (6 groups, 18 settings: group, kind, bounds, decimals, help, `requiresReason`), `validateSetting` / `validateSettingsPatch` (one validator for the form, the action and the tests), `changedSettings`, `describeChanges`, `normalizeWordList`. |
| Service | `packages/api/src/modules/admin/`: `dashboard.ts`, `flag-admin.ts`, `settings.ts`, `rules.ts` (SLAs, funnel window), `actions.ts` (7 Server Actions; `./modules/admin/actions` is in `package.json`). Error codes `flag_not_found`, `invalid_audience`, `unknown_setting` mapped in `core/errors.ts`. |
| Portal admin | Navigation (`lib/sidebar-nav.ts`): Overview, Moderation, Payments, Catalog, People, Platform. `/admin` role-aware dashboard (`AdminDashboardView`, `lib/admin-dashboard.ts`). `/admin/flags` (`FlagsConsole`, `lib/flags-console.ts`): switch, roles, percentage, named ids, per-flag history. `/admin/settings`: one form per group, field-level sentences, reason, confirmation for the billing switch, version history with a diff (`SettingsEditor`, `SettingsHistory`, `lib/settings-editor.ts`). `/admin/system-config` redirects to `/admin/settings`. |
| Deleted | Root `system-config.ts` (`updateSystemConfig`, `getSystemConfig`), root `dashboard.ts`, `SystemConfigForm`, `PlatformSection`, `system-config-carry.test.ts` (replaced by `settings-registry.test.ts`), the duplicate bounds and `validateSettingsPatch` in `system-settings.ts`. |
| Docs | `CLAUDE.md` (a bullet and the route tree), `docs/architecture/permission-matrix.md` (note 16), `docs/architecture/marketplace.md`, the module README, `docs/ops/admin-console.md` (new runbook). |

### Skipped layers

- **Contracts, `apps/api`, `pnpm generate:api`.** The console is portal-only (Server Actions); no endpoint, no generated file changed (`generate:api` leaves no diff).
- **`marketplace-app`.** Staff have no mobile console.
- **i18n and `amharic_review.md`.** The staff console is English only, like every other admin screen; no Amharic string was added.

### Deviations from the plan and the spec

1. **The Staff entry is not in the navigation as its own page.** The plan's IA lists Staff; the page is S6.2. The nav shows "Staff" (Admin only) pointing at the v1 URL `/admin/users/administrative`, and "Users" at `/admin/users/tenants` (all three roles, Finance read-only). The route rules already carry `/admin/staff` and `/admin/locations` for when those pages arrive. "Locations" is `/admin/geography` until then.
2. **Moderation and verification SLAs are S6.1's choice.** The spec has only the payment SLA (24 h, master plan §1). The dashboard measures listings awaiting review against 24 h and verification documents against 48 h, as constants in `modules/admin/rules.ts` (like `PAYMENT_SLA_HOURS`), passed to SQL as parameters. **Owner to confirm.**
3. **"Paid" in the funnel means "holds a listing slot".** While billing is off every listing gets a free `grant` slot, so a strict "paid" step would read zero. The middle step counts slots of any source and says in its detail line how many were paid for (order, subscription, credit) and how many were the free window's. The funnel window is the last 30 days of listings created.
4. **"Rate limits" has one setting.** The table holds one rate limit (`reveal_daily_limit`); the messaging limits (30 a minute, 10 and 50 new threads) are constants in `@Gezalink/core-sdk/messaging`, not columns. Making them settings needs a migration; not done here.
5. **The billing switch is editable, behind a reason and a confirmation.** `billing_enforce` is the Stage 7 switch-on. It is in the Billing group because "billing" is a named group, but flipping it needs a written reason (the SQL door refuses without one) and a browser confirmation. Stage 7's runbook should still say who does it and when; the free launch window ends the moment an Admin saves it on.
6. **Two columns are deliberately not editable:** the retired v1 `boost_cap_per_subcity` and the display-only `call_center_working_hours`. They are carried into every version like the rest. `SETTINGS_NOT_EDITABLE` lists them and a test fails if a new column is neither editable nor listed.
7. **A flag's audience is kept while it is off**, and a flag cannot be created or deleted from the console (the keys are `FLAG_KEYS`; the S0.2 test pins the seed to them). A reason field was not added: the S0.2 audit trigger records who, when, and the old and new rows, but it takes no note.
8. **Settings history compares a version with the one before it, in the page shown** (15 versions); the oldest version shown says there is nothing older to compare with if the table has no earlier row. The reason of a version is read from its audit row, so versions written before S6.1 show none.
9. **A legacy-sweep pin changed.** The deleted `system-config.ts` and the old settings hub took their pinned hits with them (`infra/scripts/legacy-sweep-pending.txt`, two lines removed).

### Tests

- `packages/core-sdk` `settings/settings.test.ts` (18): the registry, bounds just inside and outside, decimals, word lists, patches, diffs.
- `packages/api` `modules/admin/__tests__/console.db.test.ts` (20, needs a database): a save carries every column of a version with non-default values in each kind; the history (who, why, diff); the audit row; field errors; `no_change`, `reason_required`, unknown keys, an out-of-range value at the door; Admin only in the service and in SQL; flag toggle audited with the actor, a no-op not; every malformed audience refused by the service and by the door; each dashboard section shown to its roles only and refused to the others in SQL; counts for queues, breaches, receipts, revenue and the funnel. `settings-registry.test.ts` (4) pins registry, door whitelist and Prisma model. `admin-authorization.test.ts` gains `feature_flag.manage` and the settings rows (allow and deny for all four roles, suspended). The ratchet tests were lowered (`root-actions-permissions`: debt 14 to 13, modules 12).
- Portal: `sidebar-nav.test.ts` (the nav written out role by role from spec §4), `admin-dashboard.test.ts`, `flags-console.test.ts`, `settings-editor.test.ts`, `components/dashboard/render.test.ts` (dashboard per role, flags, settings, history, empty states).

### Open

- **No browser was run.** The dashboard, the flag console and the settings editor are type-checked, linted, rendered to static HTML in tests and unit-tested; nobody has clicked through them. The confirmation uses `window.confirm`.
- **Not on production.** The migration is data-free (functions only) and safe to apply with the rest of Stage 3 to 5, after a `pg_dump`.
- **S6.2 still to do:** the users page and `/admin/staff`, then `docs/ops/moderation.md`. The Stage 6 exit gate ("each staff role completes its runbook tasks without SQL") needs those.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s61_fresh` (the S5.5 scratch database plus this migration) and `gezalink_s61_ci` (`roles.sql` + `migrate deploy`, 19 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s61_ci`.
