# Stage 6: Launch completion

Goal: what the v2 launch (v2 plan S7.3–S7.5) still needs on top of a production that runs v2. That is the billing switch-on prerequisites, a correct mobile release, the template editor, the compatibility close-out in the right order, and the launch content.

## R6.1 Billing switch-on prerequisites (S7.1 A1, Q1)

- **Type:** build
- **Resolves:** AUD-019
- **Depends on:** R5.6
- **Decision:** DEC-6

**Goal & scope.** The database refuses an order line whose amount is not the catalog price in force. Prices are loaded and verified on staging. The `billing_enforce` flip is a reviewed, logged change. **Out of scope:** online payment providers (D6: Chapa and Telebirr later), the flip itself (the owner does it per v2 S7.5).

**Target.** A new migration (trigger `fn_order_items_price_matches` on `order_items`), `packages/api/src/modules/billing/{checkout.ts,orders.ts,posting-fee.ts,subscriptions.ts,boosts.ts}` (confirm every insert path carries `price_id`), the billing DB tests, `docs/ops/payments.md`, `docs/nov_30/security_review.md` (A1 closed).

**Steps.**
1. Map every insert into `order_items` (checkout, posting fee, boost order, plan start, renew, upgrade). Each must set `price_id`.
2. BEFORE INSERT trigger:
   - `price_id` exists and belongs to `product_id`;
   - `unit_amount` = that price's amount;
   - the price was in force at the order's `created_at`;
   - `quantity > 0`;
   - otherwise raise `price_mismatch`.
   Mind the S7.1 grants: the trigger is the table owner's.
3. DB tests: a forged amount inserted as `authenticated` is refused; every real path above passes.
4. DEC-6: prices entered through `/admin/catalog` on staging; the R5.3 purchase run repeated with the trigger in place; then production, by the owner.
5. Runbook: who flips `billing_enforce`, when (the T-14 and T-3 notices of v2 S7.5), and the reason text.

**Verification & acceptance.** DB tests pass; the staging purchase run is repeated and recorded; A1 is marked closed in `security_review.md` §7.

## R6.2 Mobile release candidate

- **Type:** build
- **Resolves:** AUD-005, AUD-021, AUD-032
- **Depends on:** R3.2, R5.6

**Goal & scope.** The store build that v2 S7.4 ships:
- R3.2's deletion screen included;
- `better-auth` / `@better-auth/expo` at the server's version (1.7.30);
- a build config that cannot produce a broken binary;
- the version whose number later becomes the support floor.

**Out of scope:** store listing copy and screenshots (owner).

**Target.** `marketplace-app/package.json` + `package-lock.json`, `marketplace-app/app.json` (version), `marketplace-app/eas.json`, the root `/eas.json` (delete), `marketplace-app/.env.example`, `marketplace-app/src/lib/{api,auth-client}.ts` (no behaviour change unless a bump needs it), `.github/workflows/mobile-ci.yml` (a config check).

**Steps.**
1. Bump the two auth packages and run `tsc`, `eslint`, `jest`, `expo export`. Device smoke test: email sign-in, phone OTP, Google, sign-out, session refresh across a restart, delete account.
2. `eas.json`:
   - remove `EXPO_PUBLIC_WEB_BASE_URL` (no reader, a dead workers.dev host);
   - set `EXPO_PUBLIC_MEDIA_CDN_BASE` to the portal's CDN host (**[UNVERIFIED]** that `cdn.dangts.et` is it; the owner confirms);
   - state explicitly in a comment where `EXPO_PUBLIC_API_BASE_URL` comes from (EAS environment variables per profile).
   Delete the stale root `/eas.json` (an npm app with a pnpm config, last touched in the partner-app era).
3. A CI check in `mobile-ci.yml` fails a `production` profile without `EXPO_PUBLIC_API_BASE_URL` when built (for example `eas config --profile production --json` in CI, or a small script reading `eas.json` plus a documented EAS variable list).
4. Version bump (for example 1.3.0), EAS build, then the owner submits to the stores with the deletion path visible.
5. After rollout, the owner raises `MOBILE_MIN_VERSION_MARKETPLACE` to the **previous** v2-capable version, only when adoption allows (it feeds R6.4).

**Edge cases.** Do not run `npm install` over another person's uncommitted app changes (ask first). Keep `autoIncrement`.

**Verification & acceptance.** `mobile-ci` green, including the config check; the device checklist signed; the store review passed **[owner]**.

## R6.3 Notification template editor

- **Type:** build
- **Resolves:** AUD-017
- **Depends on:** R1.3

**Goal & scope.** An Admin edits notification wording (title and body per key, locale and channel) through the existing door `_update_notification_template`, with a live preview. **Out of scope:** new keys, channels or variables.

**Target.** `packages/api/src/modules/notifications/{templates-admin.ts,actions.ts}`, the portal page `apps/portal/src/app/[locale]/admin/notifications/templates/page.tsx`, `apps/portal/lib/{route-rules,sidebar-nav}.ts` + tests, `docs/ops/admin-console.md`, `docs/architecture/marketplace.md:189`.

**Steps.**
1. List and filter by key, locale and channel; show each key's declared placeholders (the zod schemas in `templates.ts`).
2. The edit form, with a preview rendered by the same renderer as `send.ts`, using sample variables.
3. Save through the door. Map the trigger's refusals (undeclared placeholder, `!`, emoji) to form errors.
4. "Reset to default" writes the code's default string.
5. The matrix: the door's own `_require_staff` is the gate. Use an existing key (`settings.manage`) and record this in `permission-matrix.md` notes.

**Verification & acceptance.** A DB test: Admin allowed, Moderator refused. A UI test of the error mapping. Manual: an edit appears in the next bell notice on a scratch stack.

## R6.4 Compatibility close-out, re-sequenced after the store release

- **Type:** build
- **Resolves:** AUD-016
- **Depends on:** R6.2

**Goal & scope.** Remove the 22 `gone_upgrade_required` stubs, their `http-map` routes, the four orphan RPC routes and the `deal_*` compatibility columns of `mobile_listings`. Do it only after R6.2's build is the floor and telemetry shows 14 days with no v1 call. This is v2 S7.3 and dec-8 M10, in the order that is actually possible. **Out of scope:** `archive_v1` (it stays).

**Target.** `docs/nov_30/implementation_plan/stage-7-launch.md` + `docs/nov_30/stage_7_status.md` (the re-sequence, recorded as a deviation), `infra/scripts/v1-endpoint-usage.sh`, `apps/api/src/rpc/http-map.ts`, the `pnpm generate:api` outputs, a new migration (drop the functions and view columns), `apps/api/src/__tests__/{registry,route-surface,partner-removed,error-contract}.test.ts`, `docs/dec_8/STATUS.md` (M10 done via its own trailer).

**Steps.**
1. Make the evidence reachable: the `endpoint_called` log line from production `apps/api` must reach where `v1-endpoint-usage.sh` reads it (`docker logs` export by the owner, or a log drain).
2. Record the re-sequence (S7.3 after S7.4) in the v2 docs.
3. Gate: the floor covers v2, and 14 days without a v1 call from a supported version. Otherwise commit the evidence with `Dec13-Blocked: R6.4` and stop.
4. Remove, regenerate, and write the migration. `KEPT_FOR_INSTALLED_BUILDS` becomes `[]`. Re-extract (R4.4) after production applies it.

**Verification & acceptance.** The usage-script output is attached; the api-server tests pass; old builds see `update-required` (a manual check with an old build, or named as not run).

## R6.5 Launch content sign-off

- **Type:** ops
- **Resolves:** AUD-026, AUD-027
- **Depends on:** none
- **Decision:** DEC-6

**Goal & scope.** The people tasks that block launch, tracked to completion:
- the Amharic review sheet signed by a native speaker;
- terms and privacy read by a lawyer (both languages);
- the support mailbox confirmed;
- the social and store URLs filled.

**Out of scope:** writing new copy beyond the reviewers' fixes.

**Target.** `docs/nov_30/amharic_review.md` (sign-off block), `apps/portal/messages/{en,am}.json` and `marketplace-app/src/i18n/*` (reviewers' fixes), `apps/portal/lib/site-config.ts` (`SUPPORT_EMAIL` and its TODO, `SOCIAL_LINKS`, `APP_STORE_LINKS`), `marketplace-app/src/config/app-config.ts`, `todo_v2.md`.

**Steps.**
1. Add the four items with owners and dates to `todo_v2.md`.
2. Apply the reviewers' fixes as commits (copy only). The i18n parity tests must stay green.
3. Fill `site-config.ts` with the confirmed values (DEC-6), and remove the TODO.

**Verification & acceptance.** The sign-off block is filled; the lawyer's confirmation is recorded (a date and name in `todo_v2.md`); `git grep "TODO(owner)"` finds nothing; the portal and app tests pass.

## Exit gate

- R6.1–R6.3 and R6.5 done; R6.4 done or blocked with dated evidence.
- Billing can be switched on per v2 S7.5 (the owner's decision and timing).
- Trailer: `Dec13-Gate: 6`.
