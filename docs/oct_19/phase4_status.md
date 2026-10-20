# Phase 4 status (2026-10-23)

Applied to the **self-hosted replica only**; nothing has touched production. Plan: `docs/oct_19/implementation_plan.md` §Phase 4. Migrations `20261023100000`..`20261023130000` also apply cleanly to a fresh `postgres:17` built from `roles.sql` + `prisma migrate deploy`.

| Task | State | Where |
|---|---|---|
| P4.1 staff security | Done. `super_admin`, `city_admin`, `city_finance` always take the emailed-code step (`two-factor-policy.ts`); `REQUIRE_2FA` extends it to other staff. A `session.create.before` hook refuses any other way to mint their session (Better Auth's own `/sign-in/email`, phone and Google were an open side door) and demands a one-shot password proof set by `/api/auth/login`. Per-account lockout: 5 failures, 15 min (`login-lockout.ts`). Portal exits at boot in production without `REDIS_URL` (`boot-env.ts`). The auth-migrate bridge was already gone (P1.5). | `packages/auth`, `packages/api/src/login-lockout.ts`, `apps/portal/src/app/api/auth/login/route.ts` |
| P4.2 notifications | Done by **disabling**: Telegram/WhatsApp throw `channel_not_configured` (log row `failed`, `failure_reason`); `in_app` with no recipient fails; one shared `sendViaChannel`. Exhausted-retry alerts go to super admins by SMS and email. | `cron/notification-retry.ts`, `notifications.ts` |
| P4.3 one-sitting capture | Done. SQL `capture_signed_agreement` composes the existing steps (resumable, idempotent, atomic); `close_broker_deal_v2` skips the serial only when the capturer is the closer (`code_not_entered` otherwise). partner-app: "Paper already signed by both?" card, optional serial on close. | `20261023100000` |
| P4.4 variance gate | Done. `listing_transactions.agreed_amount_variance_pct` set by trigger; `verifyDeal` refuses beyond `variance_tolerance_pct` (default 2) without an approval (`VARIANCE_APPROVAL_REQUIRED`); approval audit row carries both figures. | `20261023110000`, `deal-integrity.ts`, `finance.ts` |
| P4.5 settings | Done. Nine settings (`getSystemSettings()` 60 s cache; SQL `_cfg(key)`), defaults pinned to the old constants by test. `company_commission_percentage` dropped: it only set a bypass dispute's frozen amount, which now uses the effective `commission_rules` row. | `system-settings.ts`, `SystemConfigForm.tsx` |
| P4.6 owner page | Done, scoped read-only on purpose (option a): all 13 statuses + "Changes requested" labelled in en/am, deep link per listing into the app. | `apps/portal/lib/owner-listing-status.ts` |
| P4.7 disputes | Done. `subject_type` showing/deal/payout; SQL `raise_dispute` (payout dispute writes a `dispute_hold`; trigger blocks approve/submit/settle while open); `resolveDispute` per subject; Raise-dispute on the deal page and payouts table; payee path via `POST /v1/disputes` and a partner-app card. New matrix row `dispute.raise`. | `20261023120000`, `20261023130000` |
| P4.8 cleanup | Done. `prisma as any`: 46 → 0 (new ESLint rule in `packages/api`); 8 blanket catches now log. The casts hid a real bug: hard-delete's showings count used a nonexistent `client_id`, so it was always 0. | `packages/api/eslint.config.mjs` |

## Verification
- `packages/api` vitest with a superuser `DATABASE_URL`: 5916 passed, on the replica and on a fresh `postgres:17`. (The P2.1/P2.4 suites `SET ROLE postgres`, so they need that.)
- `apps/api`: 317 of 318; the one failure is `generated-freshness`, which compares to git HEAD and passes once the regenerated files are committed.
- portal 177, auth 22, core-sdk 72, partner-app 55 passed; `pnpm type-check` clean.

## Decisions taken (change them if the business disagrees)
1. Telegram/WhatsApp disabled rather than built (no bot token, no stored chat ids, no BSP contract).
2. The plan's snake_case `variance_approval_required` is the TS code `VARIANCE_APPROVAL_REQUIRED` (the TS union is upper case); the SQL codes are snake_case.
3. A per-account lockout lets someone who knows a super admin's email lock that account for 15 minutes. Accepted by the plan.
4. Mandatory-2FA roles can no longer sign in to the mobile apps by password (only via the code step).
5. Web owner page stays read-only (A5 option a); option b (offer response on web) is not built.
6. Deal disputes freeze nothing; payout disputes freeze the payout amount. Payout resolutions: `payout_released` or `payout_rejected`.
7. Showing-bypass disputes now use the effective commission rule (20 % fallback) instead of `company_commission_percentage`.

## Production actions, in order
1. Phase 2 and 3 lists first (baseline resolve, `migrate deploy`).
2. The four Phase 4 migrations are in the same `migrate deploy`; `20261023120000` (enum values) commits before `20261023130000`. `20261023110000` drops `system_configuration.company_commission_percentage`.
3. Set `REDIS_URL` for the portal before deploying: it now refuses to start without it.
4. Confirm `EMAIL_FROM` / `RESEND_API_KEY` work: super_admin, city_admin and city_finance cannot sign in without the emailed code.
5. Re-extract `infra/postgres/extracted/` (drops the hand-added `capture_signed_agreement` and `raise_dispute` blocks), `pnpm generate:api`, commit.
6. Ship partner-app and marketplace-app builds with the new copy.

## Production rollout (P5.1, 2026-10-20)
Applied to production: no duplicate agreements; dump taken (`~/gezalink-prod-pre-phase5.dump`, 1804 TOC entries); baseline recorded with `migrate resolve --applied`; `migrate deploy` applied all 22 migrations; `migrate status` clean; `infra/postgres/extracted/` re-extracted; `pnpm generate:api` produced no diff. `ambiguous_accepted_offers` is now a dead client key (its only raiser, `_resolve_lead_offer`, was dropped by `20261019130000`), recorded in `error-contract.test.ts`.
**Not done:** portal host env (`REDIS_URL`, `EMAIL_FROM`, `RESEND_API_KEY`), mobile builds, and the `workflow_guard_mode` flips after 7 clean days.
