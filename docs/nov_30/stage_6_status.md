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
