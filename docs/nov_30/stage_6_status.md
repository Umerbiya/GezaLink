# Stage 6 status: admin console completion and product polish

Updated as each phase lands. Plan: `implementation_plan/stage-6-admin-and-experience.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

> **Production (dec-13 R5.6, 2026-12-17):** Stages 3 to 7 are on production. All 31 migrations through `20261223100000_v2_cfg_member_execute` were applied in the release window and the new images are running (`docs/dec_13/release_runbook.md` Part F). The "not on production" wording in the phase sections below is the state when each phase landed and is kept as history. All nine `v2_*` feature flags are still OFF on production.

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

## S6.2 Users and staff

**Built on the S2.5 baseline plus S3.1 to S6.1, not on production.** The migration `20261212100000_v2_users_staff` adds no table and no column: six SQL functions, each starting with `_require_staff`, and the seed rows of two notice templates. It applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 20 migrations).

### Shipped

| Layer | What |
|---|---|
| DB migration | `_users_search` (name, email, phone or id; role, account type, status, badge, plan; one page and the total), `_user_detail` (one jsonb document shaped by the caller's role), **`_set_profile_status`** (the one door for suspend, reinstate and remove-access: the status, the audit row and the person's notice in one transaction), `_staff_list`, **`_staff_assign`** (grant, change, revoke; creates the profile of an invited person), `_staff_invite_check`. Seed rows for `account.suspended` and `account.reinstated`. |
| Shared rules | None in core-sdk: no new contract, no mobile surface. |
| Service | `modules/identity/users-admin.ts` (`searchUsers`, `getUserDetail`, `setUserStatus`, `cleanUserSearch`), `staff.ts` (`listStaff`, `checkStaffInvite`, `assignStaffRole`, `cleanStaffInvite`), `access.ts` (`propagateAccess`: deny-list and session stamps after the commit, returns `propagated: false` instead of failing), seven new Server Actions in `identity/actions.ts`. Error codes `user_not_found`, `non_staff_target`, `invalid_role` mapped in `core/errors.ts`. |
| Notices | Two keys in the catalog (44 keys, 124 template rows): `account.suspended` (carries the moderator's reason) and `account.reinstated`, category `security` (locked on), in app, push and email. The seed generator now writes one block per migration (`SEED_KEYS`), so S5.5's migration is not edited. |
| Portal admin | `/admin/users` (a GET filter form, so a view is a link; table with badges, plan, listings, open reports), `/admin/users/[profileId]` (profile, listings, verifications, reports against the person, orders, subscriptions, the entitlement stock with the grant, the audit trail, suspend / reinstate / remove access), `/admin/staff` (list with state and last sign-in, invite dialog, role select, Revoke, password confirmation). The v1 `/admin/users/administrative` and `/tenants` redirect. Navigation: Users `/admin/users`, Staff `/admin/staff`. |
| Deleted | The root `users.ts` (`listUsers`, `getUserStats`, `getUserDetail`, `createUser`, `updateUserRole`, `deactivateUser`, `reactivateUser`, `updateUserProfile`, `updateUserCredentials`, `deleteUserProfile`) and the components `UserManager`, `UserDetail`, `UserTabs`. `role-assignment.ts` keeps `suspendUser`, `reinstateUser`, `removeUserAccess` and `getBlockImpact` as wrappers over the door (the moderation console uses them). |
| Docs | `docs/ops/moderation.md` (new runbook: ground rules, listing review and rejection codes, reports, verification document standards, users, staff, scam patterns, escalation), `docs/architecture/permission-matrix.md` (note 17), `CLAUDE.md` (a bullet), `docs/architecture/marketplace.md`, the identity README, `docs/nov_30/amharic_review.md` (two rows). |

### Skipped layers

- **Contracts, `apps/api`, `pnpm generate:api`.** The consoles are portal-only (Server Actions); `generate:api` leaves no diff.
- **`marketplace-app`.** Staff have no mobile console. The two new notices are rendered by the existing push and email path; the app's notification link (`/account`) is a known route.
- **i18n.** The staff console is English only, like every other admin screen. The two notices have Amharic text, appended to `amharic_review.md`.

### Deviations from the plan and the spec

1. **The plan filter is a short list.** It lists the three seeded plan codes and "No plan"; a code the catalog adds later is reached through the URL (`?plan=<code>`), which the service accepts.
2. **The audit trail follows `audit.read`, so a Moderator or Finance sees only their own entries on a person's page.** The plan says "audit trail" without scope; the matrix says Admin all, the others own actions. A Moderator therefore does not see the suspension another Moderator wrote.
3. **Finance does not see verifications or reports** on a person's page. The spec gives Finance "read" on `/admin/users`; the sections follow the keys of the work they show (note 17).
4. **"Better Auth invite" is the existing `inviteAuthUser`** (a reset-password token, seven days) plus the invite email, not a Better Auth plugin. If the email does not go the account exists and the page says so; there is no "resend invite" button. The person can use "Forgot password".
5. **A staff role revoked is a demotion to `user`, not a deletion.** The person keeps their member account. A suspended or removed person cannot be promoted (`invalid_status`).
6. **A promotion is refused while the person owns an open listing** (`staff_owns_listings`), because staff cannot list and cannot act on what is theirs. The plan does not say it.
7. **Revoking a staff role closes the console through the deny-list, which is keyed on the person, not the role.** A later grant clears the entry (`propagateAccess`). Without Redis in production `markRevoked` throws; the action then answers `propagated: false` and the page says the console may stay open for up to five minutes. The role itself is read from the database on every action, so no action works in that window.
8. **The last-admin guard is a backstop.** The caller of the door is always an active Admin, so another Admin always remains; the guard matters for a direct SQL call.
9. **Removing access and every staff change ask for a recent password confirmation** (`requireRecentReauth`), as the Stage 4 money actions do. Suspend and reinstate do not.
10. **The legacy-sweep pin lost two lines** (the deleted components).

### Tests

- `packages/api` `modules/identity/__tests__/users-admin.db.test.ts` (19, needs a database): the list filters (role, status, account type, badge, name, id, `%` and `_` as plain characters) and refuses a plain user; a person's page per role (sections `null`, audit scope, the `can` flags); suspend writes the status, the audit row and the notice job in one transaction, reinstate queues its own notice, a reason is required in the service and in SQL, a Moderator is refused on staff in the service and in SQL, nobody acts on themselves, Finance, a plain user and a suspended Moderator are refused, removing access is Admin only and sends no notice and is terminal; the staff list is Admin only; grant, change and revoke with their audit rows and the lister presentation cleared; `staff_owns_listings`; an invited person's profile is created with the role, name, email and phone and a taken email or phone is refused; a suspended person cannot be promoted; every staff door is Admin only in SQL. `users-admin.test.ts` (15): the URL filter cleaning, the invite cleaning, and an allow and a deny per role for `audit.read`, `staff.manage`, `user.suspend`, `user.reinstate` and `entitlement.grant`. The notification catalog tests count 44 keys and 124 rows and the seed test checks one block per migration.
- Portal: `lib/users-console.test.ts` (filter links, audit words, every refusal has a sentence), `components/users/render.test.ts` (12: the list, a person's page per role, the controls, the staff console, one's own row), and `sidebar-nav.test.ts` re-pointed at the new routes.

### Open

- **No browser was run.** The pages are type-checked, linted, rendered to static HTML in tests and unit-tested; nobody has clicked through them. The suspend dialog, the invite dialog and the password confirmation are the parts to try first.
- **The invite email and the first sign-in were not exercised end to end** (it needs a mail provider and a running `apps/api`). `inviteStaffAction` runs the database door and the Better Auth calls in sequence; only the door is covered by a database test.
- **Not on production.** The migration adds functions and template rows only and is safe to apply with the rest of Stage 3 to 6, after a `pg_dump`.
- **S6.1's open item still stands:** the moderation (24 h) and verification (48 h) SLAs are the agent's choice, and the runbook repeats them.
- **Locations (`/admin/locations`)** is still `/admin/geography`; the spec's name has no page.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s62_ci` (`roles.sql` + `migrate deploy`, 20 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s62_ci`.

## S6.3 Public web UX pass

**Portal and `packages/api` only; no migration, contract or endpoint.** The pass reads what S3 to S5 built (badges, boosts, listing price history, agency pages) and adds no table, column or SQL function, so a database built the way CI builds one (`roles.sql` + `migrate deploy`, 20 migrations) needs nothing new. The plan's checklist was mostly in the code already (the search hero, Featured, the Premium strip, the shared card, the sticky filter row, the map toggle, the gallery and facts, the sticky contact bar, similar listings, the pricing page); this phase filled the gaps and rewrote the words that had stopped being true.

### Shipped

| Layer | What |
|---|---|
| Shared rules | `@Gezalink/core-sdk/saved-searches`: `ALERT_FREQUENCIES` (instant, daily, weekly, off), `alertFrequencyOf`, `withAlertFrequency`, `isAlertDue`. 10 tests. |
| Service | `public/search.ts` `getRecentlyReducedListings`; `public/lister-profile.ts` `getListingLister` (the lister card), `listAgencies` + `likePattern` (the directory), and a `db` argument on the lister reads so the rollback harness can test them; `getListingDetail` returns `lister`; `public/saved-searches.ts` `setSavedSearchAlert`; the cron `notify-saved-searches` honours the frequency. |
| Portal, home | "Recently reduced" shelf, "What the badges mean" section (`BadgesExplainer`), the stat label "From verified listers". |
| Portal, results | The Save-search dialog with an alert-frequency picker (guests are told alerts start when they sign in); `/saved-searches` has a frequency select on every row. |
| Portal, listing | `ListerCard` (right column from `lg`, after the location below it), a visible "Report this listing" (`ReportLink`), the v1 Karta-verified claim replaced. |
| Portal, new pages | `/agencies` (directory with name search and paging), `/help`, `/help/{posting,payments,safety,badges}`; Agencies and Help in the drawer, the footer and the sitemap. |
| Words | `messages/{en,am}.json`: 179 new or changed strings (the Amharic is a draft, 11 rows in `amharic_review.md`). The terms (10 sections) and the privacy policy (8) were rewritten for posting fees, boosts, plans, bank-transfer payment, credits, messaging, phone reveal, verification documents and retention; the about page, the FAQ (now 8 questions) and the contact note lost their v1 wording. |
| Lighthouse | `lighthouserc.cjs` measures nine pages (the detail page also in Amharic) and asserts by `assertMatrix`: the four budgets everywhere, the accessibility audits by name as errors, a 2.0 s LCP on the content pages. `lighthouse.yml` resolves a listing and a sub-city with `listing_is_discoverable` (the old query used `is_public`, which S2.3 removed, so the detail page was never measured). |
| Docs | `CLAUDE.md` (a bullet), `docs/architecture/marketplace.md` (badge rule 9, the pages row), `docs/nov_30/amharic_review.md`. |

### Skipped layers

- **DB migration, contracts, `apps/api`, `pnpm generate:api`.** Nothing was added to them (`generate:api` leaves no diff). The alert frequency lives in the row's existing `filters` jsonb, like the app's `notify` switch.
- **Portal admin.** The staff console has no part in this phase.
- **`marketplace-app`.** S6.4 owns the app. The new frequency is invisible to it: it keeps its own on/off switch (`notify`), which the web reads as "off" or "instant".

### Deviations from the plan and the spec

1. **"City tiles" are the existing sub-city tiles ("Popular areas").** The search has no `city_id` filter, and adding one touches the search contract, the app and the saved-search shape. S6.6's city landing pages (`/addis-ababa/apartments-for-rent`) are where a city filter belongs.
2. **The alert frequency is not a column.** `alert_frequency` sits in `saved_searches.filters` next to `notify`, so no migration and no contract. A build of the app that rewrites a row's `filters` when it toggles `notify` drops the key, and the row then reads as "instant" (what it was before this phase), never as "off". S6.4's parity list should carry "frequency picker in the app".
3. **"Instant" means within the hour.** The job runs hourly at :30. Daily and weekly wait 23 hours and 6 days 23 hours since the last alert (an hour short, so the job's own jitter cannot push a daily alert to 25 hours); `last_notified_at` moves only when an alert is sent.
4. **The help centre is four pages, not three.** Posting, payments and safety, plus badges (it is the home page's "What the badges mean" with room to explain). The pages are static params per locale; an unknown topic is a 404.
5. **The terms and the privacy policy are a draft written from what the code does, not legal advice.** Both languages need a lawyer. Several things they state rest on the open decisions: refunds and credits (Q3's default: credit, not cash, no pro-rata plan refund), the 90-day chat hold (Q8), VAT included (Q2's default), the free launch period (Q4). Change the words with the decision, and `help-claims.test.ts` will say which sentence is now wrong.
6. **The company pages lost their v1 claims.** "Karta-verified", "agent-accompanied", "verified channel" and "Talk to GezaLink" were false in v2; about, FAQ, contact, footer and the home copy were rewritten (the plan only asked for terms and privacy). `help-claims.test.ts` fails if one comes back.
7. **The word "verified" appears in the explainer and the help pages.** The S6.5 copy lint ("verified only under `badges.trust.*`") needs an exception for `badges.explain.*` and `help.*`, which describe the badges; they use it only for the three trust badges. The same goes for `home.statsVerifiedListings`, which counted before this phase.
8. **A "Karta number" is shown as given, not as checked.** `listingDetail.kartaGiven*` replaces `kartaVerified*`: only a trust badge may say verified (D17), and Gezalink does not check Karta documents in v2.
9. **The legacy sweep gained two line-level exceptions** (`verify-legacy-sweep.sh`): the sentence "no commission" in the public English copy (D11), and `help-claims.test.ts`, which has to name the retired claims. `en.json` fell from 12 pinned hits to 8.

### Tests and checks

- `packages/core-sdk` `saved-searches/saved-searches.test.ts` (10): the four names, the default for an old row, `notify: false` winning, both keys written, the 23 h and 6 d 23 h gaps.
- `packages/api`: `notify-saved-searches.test.ts` (6: which searches the hourly job reaches by frequency, `last_notified_at` moving only on a send), `saved-search-alert.test.ts` (6: only the caller's own row, both keys written, nothing written when unchanged), `public/__tests__/web-pages.db.test.ts` (10, needs a database: Recently reduced equals the `price_reduced` badge and drops a closed listing, the lister card for an agency and an individual with no contact details and a badge that goes when its document expires, the directory's order, escaping, hidden and suspended agencies, paging), `help-claims.test.ts` (7: every number the public words quote is pinned to its constant, and the retired v1 claims fail the build). The `public-actions-permissions` scan covers `setSavedSearchAlert` (an opt-out with a reason).
- Portal: `lib/help.test.ts` (10: every topic has title, summary and sections in both languages, same shape in en and am, no exclamation mark or emoji, links point at real topics, the wizard limits quoted in the help). The existing guards (`am-parity`, `tokens-contrast`, `no-raw-controls`) caught one empty Amharic string, now fixed.
- Whole suites: portal type-check, portal vitest, portal and api lint, core-sdk vitest and the `packages/api` suite (95 files against a database built the way CI builds one: `roles.sql` + `migrate deploy`, 20 migrations) pass; `pnpm generate:api` leaves no diff; `verify-legacy-sweep.sh` is clean.
- **Browser, run in headless Chrome (v153) on a portal started against a scratch database with seeded listings, two agencies and an individual:** 15 page, width and theme combinations (home, results, listing, agencies, help, safety in English and Amharic, badges, terms; 320 px light and dark, 1280 px) with axe-core 4.11 (WCAG 2 A/AA, 2.1, 2.2 AA and best-practice rules): **no horizontal overflow at 320 px and no violation on any of them**. The first run found five defects in components that existed before this phase, all fixed here: the inactive purpose tab was 4.44:1 (now `text-muted-foreground`), the property-type chip row scrolled sideways with no keyboard access, `ChoiceGroup` carried `aria-orientation` on a `role="group"` (now `role="toolbar"`), and the listing's map preview put interactive controls inside `role="img"` (now `inert`).

### Open

- **Lighthouse has not run.** No network here, so `lhci` could not be installed; the budgets and the workflow were edited and the config loads, but the first real run is on GitHub (manual trigger), and it will probably need the small fixes the workflow's own header predicts. The workflow's seed has no listings, so a bare run leaves out the detail, filtered and Amharic URLs.
- **Keyboard paths and screen readers were not driven by hand.** Axe covers the mechanical rules; nobody tabbed through the Save-search dialog, the directory or the help pages, and no screen reader was used. The chat thread's `aria-live` region was already there and was not changed.
- **Not checked in a browser:** the Save-search dialog's open state and the `/saved-searches` frequency select (rendered in no test and not clicked), Amharic on the other new pages (only `/am/help/safety` was loaded), and anything signed in. The scratch listings have no photos, so cards and the gallery were seen with their empty states only.
- **Legal and language review.** The terms, the privacy policy and every Amharic string are drafts (see deviation 5 and `amharic_review.md`). The help page says "Then a moderator reviews it" without a time, because the 24 h moderation SLA is still S6.1's assumption to confirm.
- **For S6.4:** the app has no alert-frequency picker, and its on/off switch rewrites `filters` without `alert_frequency`. **For S6.5:** the copy lint needs exceptions for `badges.explain.*` and `help.*` (deviation 7). **For S6.6:** the directory and help pages are in the sitemap; city landing pages, `Residence` JSON-LD and the closed-listing 410 are still to do.
- **Other v1 words remain in `en.json`** in namespaces this phase did not touch (`appointments`, `account.showings`, ...), pinned in `legacy-sweep-pending.txt` for S7.3.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s63_ci` (a copy of the S6.2 CI-built database, plus seeded demo data for the browser run) and `gezalink_s63_test` (the same, clean, for the database tests). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s63_test`.

## S6.4 Mobile UX pass

**Built on the S2.5 baseline plus S3.1 to S6.3, not on production.** No migration: every read and door already existed (S3.5, S4.6, S4.7, S6.3). What is new is the app's reach into them: **14 contract-first endpoints** (13 in `billing` and `identity`, one lister read), the app screens that use them, the onboarding role choice, and a rewrite and test of `lib/deep-link.ts`. `pnpm generate:api` produced the new client and OpenAPI entries (156 operations, 14 more).

### Shipped

| Layer | What |
|---|---|
| DB migration | Skipped. Nothing was added to the database. |
| Contracts | `billing.getPricing` (public), `getMyPlan`, `subscribe`, `renewPlan`, `upgradePlan`, `downgradePlan`, `cancelPlan`, `listMyInvoices`, `getInvoiceDownload`; `identity.getMyAgency`, `isAgencySlugAvailable`, `becomeAgency`, `updateAgency`, `getListingLister`. Each handler is a one-liner into the S4.6, S4.7 and S3.5 services (`HANDLERS`); the services' own `assertCan` and the SQL doors are the authority, so **no new matrix key**. |
| Service | `modules/identity/lister.ts` (`getListingLister`: `_listing_lister` + `public_lister_page` / `public_agency_page`, the web card's own functions, so the two cannot differ; `// permissions: n/a` because the page is public and `_listing_lister` already answers nothing for a listing the caller cannot see). |
| Shared rules | `@Gezalink/api-client` `savedSearchAlerts` (the S6.3 alert frequency, the app's copy, held equal to `core-sdk/saved-searches` by `__fixtures__/saved-search-alerts.json`, both suites run it). `core-sdk/src/__fixtures__/notification-links.json` is **generated from the template catalog** (`pnpm --filter @Gezalink/api generate:notification-links`; `notification-links.test.ts` fails if it is stale). |
| App, tabs | Home · Search · Inbox · Favorites · Account (the structure already existed from S5.6; the labels now read "Home" and "Favorites"; the Inbox tab stays behind `v2_messaging`). `tabs.test.ts` pins the five screens, their order and names. |
| App, onboarding | The three v1 slides ("virtual tours", "secure your keys") are replaced, and a fourth step asks **"I'm looking" / "I'm listing" / "I'm an agency"**. The choice is stored (`Gezalink_onboarding_intent`) and **read once, after sign-in**, to open its first screen: looking → Search, listing → `/my-listings/new` (the wizard's own phone gate and posting fee apply), agency → `/become-agency`. Skip on the last step opens Home as before. `lib/onboarding-intent.ts` is pure and tested. |
| App, deep links | `lib/deep-link.ts` rewritten as a route table with a fixed depth per route (`/listing/<id>/extra` is not a route), a translation step for the server's spellings (`/account/verification`, `/owner/*`, the portal's `/listings/<id>`, `/dashboard/{plan,invoices,orders/<id>}`, `/offers/received`, `/account/notifications`) and a plain-path check (no scheme, `//host`, `..`, backslash). `deep-link.test.ts` resolves **every one of the 44 template keys** from the generated fixture and asserts the family each lands on. |
| App, screens | **Plan & billing** (`/plan`, flag `v2_subscriptions`): the pricing sheet by period for a member with no plan; for a member the plan, its status, the paid-through date, usage, boost credits, a pending downgrade, the open order, and the five doors (renew, upgrade, smaller plan, stop renewing, keep renewing); buying opens the order and sends the person to the existing `/orders/<id>` payment screen. **Invoices** (`/invoices`, flag `v2_billing`): the buyer's invoices and the English or Amharic PDF through the five-minute presigned link. **Agency page** (`/become-agency`): create (slug check, business name, about in both languages, address, phone, website, languages) and edit; the licence is the existing Verification screen. **Lister card** on the listing screen (replaces a v1 "listed by" block that read an advisor-era field). **Saved searches**: the alert frequency (instant, daily, weekly, off) in the save sheet and on every saved search; a change writes both `notify` and `alert_frequency`, so the app no longer drops the key the web set (S6.3 deviation 2). **Legal**: terms and privacy now open the portal's page in the person's language (see deviation 3). **Help centre** entry in Account. Account lists Agency page, Plan & billing and Invoices. |
| i18n | `src/i18n/plan-messages.ts` (en + am, about 210 strings); `lib/plan-errors.ts` + `plan-errors.test.ts` (31 codes, held to the contracts' error lists and to the catalog); `apps/api`'s error-contract test reads the new map. Amharic drafts are in `amharic_review.md` (8 rows). |
| Docs | `marketplace-app/CLAUDE.md`, `CLAUDE.md` (a bullet), this file. |

### Skipped layers

- **DB migration.** Nothing needed one.
- **Portal web and portal admin.** The phase is the app's; the web pages the app is held against were S6.3's.

### Web ↔ mobile parity checklist

Legend: ✅ same flow in both · 🔧 gap closed in S6.4 · ↗ closed by opening the web page (one source of truth) · ⚠ **open**, with the reason. "Web" is the portal's v2 route; "App" is `marketplace-app`.

| # | Flow | Web | App | State |
|---|---|---|---|---|
| 1 | Search with filters, sort, Premium strip, map toggle | `/listings`, `/map` | Search tab, `/map` | ✅ (S4.5) |
| 2 | Featured first on the home feed | `/` | Home tab | ✅ (S4.5) |
| 3 | "Recently reduced" shelf and "What the badges mean" on Home | `/` | the `price_reduced` badge shows on every card and the listing; no shelf. Badges are explained in the Help centre (↗) | ⚠ shelf not built (the app's Home is the ranked feed, a product choice to confirm); badge explainer ↗ |
| 4 | Save a search with an alert frequency | Save dialog, `/saved-searches` | save sheet, `/saved-searches` | 🔧 |
| 5 | Listing detail: gallery, facts, amenities, approximate map, similar, report | `/listings/[id]` | `/listing/[id]` | ✅ |
| 6 | Lister card (name or business, badges, responds quickly, member since) | `ListerCard` | `ListerCard` (`identity.getListingLister`) | 🔧 |
| 7 | Contact: message, offer, viewing request, show phone | listing page | listing screen | ✅ (S5.x) |
| 8 | Favorites | `/favorites` (guest store by design) | Favorites tab (server, signed in) | ✅ |
| 9 | Inbox and thread | `/inbox` | Inbox tab | ✅ (S5.6) |
| 10 | Offers made and received | `/offers`, `/offers/received` | `/offers` | ✅ (S5.2) |
| 11 | Viewings, location gate, `.ics` | `/viewings*` | `/viewings*` | ✅ (S5.3) |
| 12 | Notification list | `/notifications` | `/notifications` | ✅ |
| 13 | Notification preferences and language | `/account/notifications` | `/notification-settings` | ✅ (S5.5) |
| 14 | Open the screen a notice points at | links in email | `resolveDeepLink`, 44 keys tested | 🔧 |
| 15 | Profile | `/account/profile` | `/profile` | ✅ |
| 16 | Verification (ID, licence, phone) | `/account` | `/verification`, `/verify-phone` | ✅ (S3.6) |
| 17 | My listings, wizard, status doors, renew | `/dashboard` | `/my-listings*` | ✅ (S3.6) |
| 18 | Bulk actions on the listings table | `/dashboard` | per-listing actions only | ⚠ web only by design: a multi-select table is not a phone pattern; every action exists one by one |
| 19 | Pay a posting fee or boost (bank transfer, receipt) | `/dashboard/orders/[id]` | `/orders/[id]` | ✅ (S4.4) |
| 20 | Buy a boost | boost sheet | `/my-listings/[id]/boost` | ✅ (S4.5) |
| 21 | Plan: pricing, subscribe, renew, upgrade, downgrade, stop renewing | `/pricing`, `/dashboard/plan` | `/plan` | 🔧 |
| 22 | Invoices and PDF | `/dashboard/invoices` | `/invoices` | 🔧 |
| 23 | "Billed to" details (name, TIN, address) on invoices | `/dashboard/invoices` | not in the app | ⚠ needs two more contracts (`getBillingDetails`, `saveBillingDetails`); a TIN added on the web applies to the next invoice either way |
| 24 | Become an agency, edit the agency page | `/become-agency` | `/become-agency` | 🔧 |
| 25 | Agency logo and cover images | `/become-agency` | not in the app | ⚠ the upload path (`agencies/<profile>/`) has no app screen |
| 26 | Agency directory, agency page, lister page | `/agencies`, `/agencies/[slug]`, `/users/[id]` | the lister card links an agency to its web page (↗) | ⚠ directory and page not built: they read through the public layer (Prisma), so the app needs new module services and contracts |
| 27 | Listing analytics | `/dashboard/analytics` | a card on each own listing | ⚠ the account-wide overview is web only |
| 28 | Help centre, pricing text, FAQ, contact | `/help*`, `/pricing`, `/company/*` | Account → Help centre ↗; pricing is the plan screen | ↗ |
| 29 | Terms and privacy | `/company/terms`, `/company/privacy` | `/legal` opens the web page ↗ | 🔧 (the app's copy was v1 text) |
| 30 | First-run: choose what you came to do | n/a | onboarding step | 🔧 (app only) |

### Deviations from the plan and the spec

1. **The tab structure was already in place.** S5.6 shipped Home · Search · Inbox · Favorites · Account; S6.4 renamed two labels (Explore → Home, Saved → Favorites) and pinned the structure with a test. "Verifications" and "Settings" are Account menu entries (they were), now with Plan & billing, Invoices, Agency page and Help centre.
2. **The plan names five Account entries; the app reaches them through the existing menu, not a tab.** "My listings, Plan & billing, Verifications, Settings" are rows in the Account list; the list is longer than that now.
3. **Terms and privacy are not in the app any more.** The in-app text was the v1 brokerage wording (S6.3 rewrote the web's). Two copies of a legal text drift, and the web's is a draft that still needs a lawyer, so the app opens the web page instead of carrying its own. This needs a connection; offline, the screen shows the button and the system browser fails with the app's link-error alert.
4. **Buying a plan opens an order; the payment screen is S4.4's.** The plan screen has no payment form of its own. A renewal or an upgrade is the same: the call returns the order and the app navigates to `/orders/<id>`.
5. **The app does not filter plans by account type on its own authority.** It shows the plans with a price for the period that are open to the caller's type (an agency, as `getMyAgency` says, or an individual) and the server still refuses with `plan_not_allowed_for_account`.
6. **The onboarding choice does not change what an account can do.** A seeker and a lister are one account (`account_type` is presentation). The choice only picks the first screen. "I'm an agency" opens the agency form; it does not make the account an agency until the form is saved.
7. **The onboarding intent survives sign-in, not a reinstall,** and opens its screen once. A person who skips the role step lands on Home.
8. **`onboarding.getStarted`, `legal.lastUpdated`, `legal.languageNote`, `savedSearches.notifyOn` and `notifyOff` were deleted** (no screen reads them).
9. **`/owner/*` links now resolve to `/my-listings/*` directly** instead of through the redirect screens (which stay for an old build's links).

### Tests and checks

- `marketplace-app` (jest): `deep-link.test.ts` (57: the 44 template keys and what each family opens, depth, spellings, hostile links), `plan-errors.test.ts` (35), `plan.test.ts` (9), `agency.test.ts` (6), `onboarding-intent.test.ts` (3), `tabs.test.ts` (3). Whole suite: 36 suites, 473 tests; `npx tsc --noEmit` and `npx eslint .` are clean.
- `packages/api`: `notification-links.test.ts` (2: the fixture equals the catalog), `identity/__tests__/lister.db.test.ts` (2, needs a database: an agency by its business name, an individual by a first name and an initial, no phone or email, `null` for a listing the caller cannot see).
- `packages/core-sdk` and `packages/api-client`: the alert-frequency fixture runs in both suites.
- `apps/api` `error-contract.test.ts` now reads `plan-errors.ts`.

### Open

- **The five ⚠ rows above** (3, 23, 25, 26 and 27). Each needs a decision or a contract, not UI alone; rows 26 and 27 are the larger ones.
- **No device run.** Nothing here was run on a phone or a simulator: the plan, invoices and agency screens, the role step and the lister card are type-checked, linted and unit-tested for their logic, and have never been drawn. The first things to try: the role step on a small screen, the plan screen with an open order, the PDF link (R2 is not wired in this environment), and a cold start from a notification.
- **The Amharic is a draft** (`amharic_review.md`, S6.4 rows). The money sentences in `plan.*` need a Finance reader.
- **The Expo router types** (`.expo/types/router.d.ts`) are generated by `expo start`; a fresh checkout type-checks without them, but the typed `router.push('/plan')` calls are only checked after one `expo start`.
- **The moderation SLA (24 h) and verification SLA (48 h) assumptions from S6.1 still need the owner's confirmation.**
- **v1 leftovers in the app** (`showings-repo`, `deals-repo`, `advisor-card`, the `owner/*` redirect screens, the legacy `get_broker_status` call) are S7.3's.

### Scratch databases

`gezalink_s63_test` (clean) was used for the database tests; no new database was made. Run them with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s63_test`.

## S6.5 i18n and copy

**No migration, no contract, no endpoint.** Tests, two copy fixes and the review sheet.

### Shipped

| Layer | What |
|---|---|
| Parity | en/am key parity was already 100% on disk and already tested for the portal (`__guards__/am-parity.test.ts`: keys, Ethiopic script, ICU placeholders; 1,933 keys per language). The app's test compared keys only; `i18n/messages.test.ts` now also checks Ethiopic script (a short allow-list of Latin values: the language's own name, WhatsApp and Telegram, the brand as an actor, a URL) and `{placeholders}`. |
| Copy lint | Portal `__guards__/copy-lint.test.ts` and app `i18n/copy-lint.test.ts`: no exclamation mark and no emoji in a notification namespace; "verified" outside `badges.trust.*` only on a listed key (each with its reason; a stale entry fails); no `badges.status.*` line says it in either language; the Amharic word only where the English says verified, confirmed or checked. `packages/api` `catalog.test.ts` gains a "says verified only when it names a trust badge" case per key and language (the exclamation and emoji rules were already there for all 44 keys). |
| Copy fixes the lint found | Portal `owner.ctaBody` ("verified, pre-screened renters and buyers": Gezalink checks no seeker) and `map.metaDescription` ("verified listings": a listing is never verified), both languages. App `about.missionBody` still held the v1 "managed marketplace ... we mediate ... verified" text in both languages; it now carries the portal's `company.aboutP1` wording. |
| Spelling | Amharic "እቅድ" → "ዕቅድ" (plan) and "መልዕክት" → "መልእክት" (message): one form each, the majority one, in the portal and app catalogs. |
| Review sheet | `amharic_review.md` now opens with a reviewer guide (what the tests already hold, what to read first), rows by phase (998), the terms that are written two ways with their counts (moderator, account, listing, offer vs. discount, plan) and a sign-off block. Four S6.5 rows added. |

### Skipped layers

DB, core-sdk, `packages/api` services, `apps/api`, `generate:api`, admin: nothing to change.

### Deviations from the plan

1. **"verified only under `badges.trust.*`" is a lint with a reasoned allow-list, not a literal ban.** Read literally it forbids "Verify your phone" and "your verified phone number" (95 lines in the portal alone), which are true statements about a phone confirmed with a code or a document a moderator approved. The rule's purpose (D17) is that a status badge, a plan, a boost or a listing is never called verified. The lint fails on any new line that says it until someone lists the key and says what it is of. `verify...` (the verb) and `verification` are not matched.
2. **The Amharic side is looser by necessity.** Amharic uses one root for verified, confirmed and checked ("ተረጋግጧል" is also "the viewing is confirmed"), so the Amharic word is allowed wherever the English says one of the three, and refused on every status badge and on any notice the English does not call verified, confirmed or checked.
3. **The notification namespaces are named differently from the plan's `notifications.*`.** The portal's are `notificationsCenter.*` and `notificationPrefs.*`, the app's `notifPrefs.*` and `account.notification*`; the lint matches by prefix (`^notification`). The words of the notices themselves are the template catalog, linted in `packages/api`.
4. **The Amharic was not reviewed by anyone.** The sheet is consolidated and ready, the sign-off block is empty. The Stage 6 exit gate item "the Amharic review sheet is signed off" is open until a native speaker fills it.

### Open

- **Native-speaker sign-off** (above), and the five terms to decide once. Applying a decision to the notification templates needs a migration (their seed block is generated from `templates.ts`).
- **The seeded plan rows of the S4.1 migration** still spell "እቅድ"; a migration is needed once the form is confirmed.
- **The staff console is English only** by design, so it has no Amharic and no parity to hold.

## S6.6 SEO

**Built on the S2.5 baseline plus S3.1 to S6.5, not on production.** One small migration, `20261213100000_v2_seo_closed_listings` (a column, a trigger function and its trigger, a backfill); it applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 21 migrations; scratch database `gezalink_s66_ci`, port 55432).

### Shipped

| Layer | What |
|---|---|
| DB migration | `listings.closed_at` (timestamptz) and `trg_listings_closed_at` (BEFORE UPDATE OF status): stamped on the way into rented, sold, expired, removed or archived, **kept** when one closed status turns into another, cleared when the listing leaves the set (a renewal). Backfill: `expires_at` for an expired listing, `updated_at` for the others. No door, grant or table. |
| Shared rules | `@Gezalink/core-sdk/seo` (new subpath): `listingPageState` (live / closed with days left / gone / hidden), `CLOSED_LISTING_WINDOW_DAYS` (30), `landingSegment` / `parseLandingSegment` (strict, 12 keys), `citySlug`, `landingPath`, `RESERVED_FIRST_SEGMENTS`. 23 tests. |
| Service | `public/landing.ts` (`listLandingCities`, `computeLandingIndex` / `getLandingIndex`, `getLandingPage`, `landingFilters`), `public/listing-detail.ts` (`getListingDetail` now answers for closed listings inside the window and returns `closed` and `expires_at`; `getListingAvailability`; the sitemap read is capped at 45,000 and newest first), `public/lister-profile.ts` (`listAgencySlugsForSitemap`), `public/search.ts` (`SearchFilters.city_id`; `runFeatured` and `getFeaturedListings` take a `match` filter). |
| Portal | Landing route `(public)/[city]/[segment]`; the listing page's closed state, noindex metadata and new JSON-LD (`lib/listing-seo.ts`: `RealEstateListing` + `Residence` + `Offer`); `GET /api/listing-availability/[id]`; the proxy's 410 rewrite to `(public)/gone`; the sitemap (landing pages, agencies, listings); `robots.txt` (`/*/gone`); the home page's "Popular searches" (`PopularSearches`). |
| i18n | `landing.*` (21 strings), `listingDetail.closed*` (7), `errors.listingGone*` (3), `home.landing*` (2), en and am, appended to `amharic_review.md`. |
| Docs | `CLAUDE.md` (a bullet), `docs/architecture/marketplace.md` (a subsection). |

### Skipped layers

- **Contracts, `apps/api`, `pnpm generate:api`, `marketplace-app`.** SEO is a web concern; the app has no landing pages, and `city_id` is in the portal's filter schema, not the search contract. No matrix key (public reads, like S6.3's).
- **Admin.** Nothing to administer: the pages follow the data.

### Deviations from the plan

1. **A paused listing is a 404, not a page with a canonical.** The plan lists "canonical tags for paused or closed listings". A paused listing was hidden by its lister, and showing its content to a crawler would undo that, so it stays a 404 (it comes back as a 200 on resume). Closed listings carry their own canonical with `noindex, follow`.
2. **A listing taken down by a moderator or deleted by its lister is 410 at once**, not after 30 days: the plan's 30 days is for closed listings ("No longer available" and similar listings), and nothing about a removed listing should be shown.
3. **Expired counts as closed** (30 days with the note, then 410), with rented and sold. An expired listing can be renewed; a renewal clears `closed_at` and the address is a 200 again.
4. **The 410 is made by the proxy**, because a Next page cannot set its status. This is the one public view that makes a lookup (a loopback request to `/api/listing-availability/<id>`, remembered for a minute per process; any failure means "let the page decide", so a fault can only produce a 404, never a wrong 410). With a cold cache a deploy costs one lookup per listing viewed.
5. **No city slug column.** The slug is computed from the city's name (`addis-ababa`); a rename changes the address, and a city whose name has no Latin letters has no landing pages. A stored slug needs a migration and the geography form to maintain it. A request for the old address is a 404, with no redirect.
6. **Landing pages are city × purpose × type only**, plus the all-types page (`properties-for-rent`) of each purpose; no sub-city pages (the area chips link into `/listings`).
7. **The sitemap is one file.** Listings are capped at 45,000 (newest first). Past 50,000 URLs in total it needs `generateSitemaps` and an index.
8. **A Featured listing can also appear in the organic list below the strip** of a landing page (the strip is a placement, not an exclusion); the Premium strip is excluded as on the listings page. The home page does the same.

### Tests

- `core-sdk` `seo/seo.test.ts` (23): the state of every status and the window's edges (29.5 days, exactly 30, a missing date is never 410), the twelve segments both ways, near-duplicates refused, city slugs.
- `packages/api` `public/__tests__/landing-seo.db.test.ts` (9, needs a database): the trigger on every closed status, closed to closed, a renewal, an edit that is not a status change; a landing page holds exactly the discoverable listings of its city, purpose and type; the Featured strip is live, in the city and matching only; an address that is not one is null; an inactive city has none; the index counts what the pages show; the agency list.
- Portal `lib/listing-seo.test.ts` (8): the graph's links, the facts, no coordinates for an obfuscated pin, rent per month, availability by state, land as a place, no contact detail; the landing `ItemList`.

### Open

- **Not seen in a browser or by a crawler.** Type-checked, linted and unit and database tested; nobody has requested a gone listing through the proxy (the `{ status: 410 }` rewrite follows the pattern the admin 404 already uses), run the Rich Results test on the JSON-LD, or looked at the landing page. Do these on staging.
- **Old closed listings.** The migration dates listings that closed before it from `updated_at`, which for those the S2.3 migration moved is the cut-over, so they keep their page until 30 days after it, not 30 days after they really closed.
- **Amharic sign-off** of the 33 new strings (`amharic_review.md`).
- **Not on production.** The migration ships with the other Stage 3 to 6 migrations after a `pg_dump`.

## Stage 6 gate on staging (dec-13 R5.3, run 2026-12-15)

**Verdict: NOT passed. `Gate-Passed: 6` is not recorded.** The three consoles work without SQL; three items were not run or are open. Evidence: `docs/nov_30/stage_6_gate/`.

| Item | Result | Evidence |
|---|---|---|
| C6.1 Moderator | PASS in the database, **sign-in propagation not verified** | approve and reject a listing; read a reported chat thread (a report was not resolved or dismissed); **verification**: the lister uploads an ID, the moderator approves (Verified Owner appears on `/me/verifications` badges), **revokes** (reason required) and the badge is gone at once, with both notices mailed; **suspend** needs a reason, the member keeps reads and a write is `account_suspended` 403; reinstate. **Staging has no Upstash deny-list** (the runbook's prerequisite was never created), so after a suspension the console says "Saved, but the sign-in gates could not be updated" (`suspend-propagation-warning.png`): the status change, the audit row and the write refusal work, but whether the middleware closes the console at once was **not tested**, nor was the staff revoke's "out at the next request". Screenshots: `verification-*.png` |
| C6.2 Finance | PASS | the daily routine of C4.10; bank accounts and catalog read only for Finance (no edit controls); `/admin/staff` shows the Finance dashboard instead (a role without access is sent to its own overview) |
| C6.3 Admin | PASS | dashboard per role shows only that role's sections; flags page; settings (`billing_enforce` needs a reason and a confirmation); **staff**: invite (asks for the admin's password, emails the invitation), change role, revoke (password again; the person is a plain `user` again; the next-request lock-out is the untested propagation above); system/jobs and audit load |
| C6.4 en/am parity | tests PASS, walk **partial** | `am-parity` 4 passed; the app's `messages` suites 9 passed; the browser walk of `/am` was done for the digest and home only |
| C6.5 Amharic sign-off | **open** | the sign-off block of `amharic_review.md` is empty (R6.5) |
| C6.6 Lighthouse and axe | axe PASS on public pages, **Lighthouse and member pages not run** | axe (wcag2a/aa, 21aa, best practice): sign-in, search, listing, home, pricing, `/am` home all 0 serious or critical. Not run: `lhci autorun`, and axe on the wizard, inbox, order and plan pages (member sessions) |
| C6.7 parity checklist on a phone | **not run** | no device; the three open rows (3, 18, 23) remain undecided |
| C6.8 crawl and the 410 | PASS with two findings (F4) | a rented listing inside 30 days is 200 with `noindex, follow` and out of the sitemap; a removed listing answers **410** (with `x-robots-tag: noindex`); sitemap and the landing page load; **the Rich Results test was not run** |

### Findings (reopen S6.6)

- **F4a: removal reaches the 410 late.** After a take-down, the page kept answering 200 for between about 30 seconds and five minutes (two listings; the availability endpoint already said `gone`, and the page then flipped to 410 with no change). The proxy's own cache is 60 s, so something else holds it. A crawler would see a removed listing as live for that window.
- **F4b: a hidden or unknown listing is a soft 404.** A paused, pending or non-existent listing id renders the not-found page with `noindex` but **HTTP 200** (the not-found fallback is streamed after the headers). The spec and `listingPageState` say 404. Compare the 410 path, which the proxy can set.
- **F4 fix (2026-12-16, dec-13; not yet verified on staging).** *F4b, cause found:* `listings/[id]/loading.tsx` makes the page stream its shell with 200 before `notFound()` runs (Next: "after streaming starts, the status code remains 200"). The proxy now asks the same availability endpoint and rewrites a `hidden` or `missing` listing to the new `/{locale}/listing-unavailable` page (the listing's own not-found words, `noindex`, disallowed in robots.txt) with a real **404**; `gone` is still 410. *F4a, cause **not** reproduced:* the proxy's cache was a minute for every answer, the availability endpoint said `public, max-age=30`, and the page is ISR with `revalidate = 300`, which together fit "30 seconds to five minutes" but were not separated by an experiment (no portal server was run locally: its `.env.local` is not safe to load). What changed: the proxy remembers `gone` for 5 minutes (terminal) and every other answer for 10 seconds, the endpoint is `no-store`, and a failed lookup is not remembered. `apps/portal/src/gone-listing.test.ts` pins the routing, the 404 and the lifetimes with a fake clock. **Verify on staging with a stopwatch:** take a listing down and poll `curl -s -o /dev/null -w '%{http_code}\n'` every 2 s; the 410 must appear within about 15 s. If it still takes minutes, the cause is outside the proxy's cache and this finding stays open.
- **Suspended accounts can still write through the app's direct routes** (a saved search succeeded while suspended): the gap already recorded in `docs/dec_13/deviations.md` under R2.4, now confirmed on a live database.

- **F4, root cause found on staging (2026-12-16, dec-13 R5.3 re-run).** The proxy's lookup never ran in production-like conditions: it fetched `request.nextUrl.origin`, which behind Traefik (`X-Forwarded-Proto: https`) is not an address the container can reach, so **every lookup failed, and a failure means "let the page decide"**. With the first fix (404 rewrite, shorter caches) deployed, an unknown listing was still a 200 soft 404 through the public URL while the same request straight to the container was a 404; replaying Traefik's headers one at a time showed `X-Forwarded-Proto: https` alone was enough. The fix is `lookupOrigin()` in `src/middleware.ts`: in production the proxy asks itself on `http://127.0.0.1:$PORT` (or `PORTAL_INTERNAL_ORIGIN`), elsewhere the request's own origin; three tests in `gone-listing.test.ts` pin it. **Stopwatch on staging, with that origin:** a removed listing answered 200 until the removal and **410 6 s later** (the proxy's 10 s memory), a resumed listing was served again at once, and an unknown or paused listing answered 404 with `x-robots-tag: noindex` in both languages. *Not explained:* why F4a's 410 ever appeared at all before (after 30 s to 5 min) if the lookup always failed; the page's own state check plus ISR is the likely route, but it was not traced. The cache and endpoint changes stay (they are correct and cheap).

- **F4 re-verified on staging (2026-12-16, dec-13 R5.3 re-run), on the committed build `61d999c`:** unknown listing ids answer **404** (`en` and `am`, fresh random ids, with `x-robots-tag: noindex`), a paused listing 404, a live one 200, and the removed listing 410. Stopwatch (patched build, same code): resume served again at once; removal answered 200 until the removal and **410 at 6 s**. Not re-run: the rest of the Stage 6 boxes.
