# TO BE IMPLEMENTED — Gezalink Portal (path to production)

Status legend: ✅ done · 🟡 partial / needs completion · ⬜ missing · 🔎 verify
References are to `../../project.md` sections and `../../prisma/schema.prisma`.

Ordered by **implementation dependency** — do phases top-to-bottom. Security and
financial-integrity foundations come first because everything else rides on them.

> **How this list was built:** a survey of `apps/portal/src/app/(portal)/**` and
> `packages/api/src/**`, not a line-by-line audit. Items marked 🔎 are believed done but
> should be spot-checked before shipping. The portal already has most screens and server
> actions wired — this doc is about making them *production-grade*, not building from zero.

---

## Snapshot: what already exists

- ✅ Full route tree under `(portal)/dashboard/*`: users, brokers, geography, listings
  (+ approvals/verify/media/documents/close/edit), leads, showings, transactions,
  payouts, commission, disputes, lease-contracts, finance/my-ledger, audit,
  notifications, system-config, settings.
- ✅ `@Gezalink/api` server-action layer for every domain (listings, leads, showings,
  transactions, payouts, commission-settings, disputes, leases, ledger, geography,
  users, brokers, verifications, documents, media, notifications, audit).
- ✅ Deal-close pipeline (`transactions.ts`): atomic `$transaction` creates per-payee
  `PayoutRequest` + `TransactionLedgerEntry` (commission_credit), updates broker
  `performance_rating`, and auto-creates a `LeaseContract` for rentals.
- ✅ Payout state machine (`payouts.ts`) with idempotency/duplicate guards; commission
  sum-to-100 enforced at the app layer (`commission-settings.ts`).
- ✅ Dispute flow writes `dispute_hold` / `dispute_release` ledger entries.
- ✅ Audit logging used across financial/admin actions; Sentry wired in the public layer.
- ✅ Cron *handlers* exist and are all scheduled in `apps/portal/vercel.json` — **11 jobs**
  (secured by `CRON_SECRET`): `listing-lifecycle`, `boost-expiry`, `lease-renewal`,
  `fomo-closeout`, `notifications`, `sla-breach`, `notify-saved-searches`, `media-reconcile`,
  `contact-attempt-expiry`, `showing-reminder`, `mirror-to-r2`. (The last three post-date the §5.1
  note below, which only covered the original 7 — see §5.1.)

Honest production gaps carried below: **RLS/security**, **migration drift**, **notification
delivery is stubbed**, **cron scheduling is not configured**, **media is on Supabase Storage
not R2**, **boost governance / anti-leak computation missing**, **no tests / portal CI**.

---

## Phase 0 — Security & data-integrity foundations (production blockers — do first)

- [x] 🟡 **0.1 Row-Level Security on base tables.** _Migration authored — pending apply +
      verify._ `prisma/migrations/20260703120000_phase0_portal_rls_and_commission_constraint/`
      enables RLS on `profiles` (with anon/authenticated read + self-update + admin-write
      policies via SECURITY DEFINER `fn_get_auth_user_role()`) and **deny-by-default** on 18
      Prisma-only tables (cities, sub_cities, the profile-extension tables, property_metadata,
      verifications, listing_media, showing_requests, disputes, listing_transactions, payments,
      commission_settings, system_configuration, push_subscriptions, legal_documents,
      listing_boost_records). Verified by grepping every client that the only base tables read
      via supabase-js are `profiles` (policied) and `saved_searches`/`user_favorites` (already
      RLS'd); the mobile app otherwise uses SECURITY DEFINER views/RPCs. Uses `ENABLE` (not
      `FORCE`), so the Prisma/portal connection (table owner) still bypasses — portal unaffected.
      **Remaining:** apply to the live project (SQL editor or after §0.2 baseline) and smoke-test
      an anon REST read (should 401/empty) + portal admin CRUD. *(Supersedes the standalone
      `marketplace-app/db/2026-07-03-advisor-profiles-rls.sql` draft.)*
- [ ] ⬜ **0.2 Resolve migration drift (A6).** Folder migrations ≠ applied history (pending +
      history-only), which blocks `prisma migrate deploy`. Baseline the DB
      (`prisma migrate resolve --applied …` for history-only entries, incl. the new
      `20260703120000_phase0_portal_rls_and_commission_constraint` once applied by hand), apply
      pending `20260701000001_listing_media_sort_order`, and get `migrate deploy` green in CI so
      prod deploys are reproducible. _(Needs live-DB access — ops task.)_
- [x] ✅ **0.3 Commission sum-to-100 as a DB constraint (§6.5).** Added `CHECK` constraint
      `commission_settings_sum_100` (broker+subcity+city+company = 100.00) in the Phase 0
      migration, backing the app-layer check (`commission-settings.ts:50`,
      `computeCommissionSplit`). Applies with §0.1. *(Fails loudly if an existing row is
      misconfigured — intended; fix the row first.)*
- [x] 🟡 **0.4 Seed & guard commission config.** _Guard done; seed remains._ Verified payout
      generation already hard-fails on a missing/invalid split: `transactions.ts` returns
      `NOT_FOUND` when no `CommissionSetting` matches the listing's `listing_source`, and
      `COMMISSION_SPLIT_INVALID` (from `computeCommissionSplit`) when shares ≠100 — both abort
      before the atomic payout tx. **Remaining (ops seed):** ensure a `CommissionSetting` row
      exists for all four `ListingSource` values, and seed `SystemConfiguration`
      (`GLOBAL_SETTINGS`), cities/subcities, and the founding super admin.

## Phase 1 — Financial state-machine integrity (money correctness)

- [x] ✅ **1.1 Payout transition idempotency + atomicity (§6.1).** _Verified — already
      production-grade._ `confirmDealPayment` (Approve Deal) guards against already-approved/
      settled payouts, is fully atomic, and re-reads status inside the tx. `settlePayout`
      (`approved → settled`) re-reads status in-tx (TOCTOU-safe), short-circuits idempotently
      when already settled, blocks self-settlement, and has an **explicit duplicate-`payout_debit`
      ledger guard** on top of the status check — writing the `payout_debit` + `AuditLog` +
      notification atomically. `rejectPayout` covers the `rejected` state so nothing is stuck in
      `pending`. No change needed.
- [x] ✅ **1.2 Close-out payout math.** _Verified._ `computeCommissionSplit` uses `decimal.js`
      (28-digit, ROUND_HALF_UP), throws `COMMISSION_SPLIT_INVALID` unless shares sum to 100, and
      `transactions.ts` writes per-payee `commission_credit` + `PayoutRequest` off the
      **denormalized** `listing_source` snapshot inside one atomic tx.
- [x] ✅ **1.3 Dispute resolution ledger (hardened).** All three resolutions write
      `dispute_release` + set `resolved_by_id`/`resolved_at` atomically. **Fixed two integrity
      gaps** in `resolveDispute`: (a) `resolution` is now validated against the allowlist up
      front — previously an invalid value set `dispute.status` but matched no release branch,
      freezing funds forever; (b) `split` now enforces `tenant + platform == frozen_amount`
      (money-conservation, non-negative) so releases reconcile against the `dispute_hold`; plus
      proper error-code mapping (was masking everything as `INTERNAL`).
- [ ] 🟡 **1.4 Audit coverage.** Broad coverage confirmed (payouts, transactions, disputes,
      users, geography, commission-settings, documents, subcity-profile all write `AuditLog`).
      **Remaining:** a systematic pass to guarantee **every** mutating admin action writes actor +
      old/new snapshot — audit the gaps in verification decisions, broker tier changes, and
      listing edits/overrides.

## Phase 2 — Notification delivery (currently stubbed — high impact)

- [x] 🟡 **2.1 Wire real dispatch (SMS done).** `_sendSms` now sends via a local Ethiopian
      gateway — same provider set + env contract as `send-sms-hook`
      (`SMS_PROVIDER` = `africastalking` | `smsethiopia` | `http`), with Ethiopian phone
      normalization, throw-on-failure so the existing `NotificationLog` status + `retry_count`/
      `alert_sent` machinery engages, and a dev no-op when unconfigured (mirrors
      `enforceRatelimit`). So renewal reminders, commission-claim pings, and SLA/bypass alerts now
      deliver over SMS once `SMS_*` secrets are set. **Deferred by decision:** `_sendTelegram` /
      `_sendWhatsApp` remain stubs until those providers are chosen.
- [x] 🟡 **2.2 In-app + web push.** In-app is wired — the dispatcher writes `InAppNotification`
      rows (title/body/deep_link) for the `in_app` channel. **Remaining:** confirm the portal bell
      surfaces them and wire `PushSubscription` web-push (or formally defer).

## Phase 3 — Lead / showing operations (§2.6)

- [x] ✅ **3.1 Realtime lead delivery.** The client was already wired — `LeadsTable.tsx`
      subscribes to Supabase Realtime `postgres_changes` on `leads` (INSERT + UPDATE) filtered by
      `assigned_subcity_admin_id` and prepends/updates rows live. **Fixed the two DB-side gaps
      that made it silently no-op** (migration `20260703130000_phase3_leads_realtime`): (a) the
      `leads` SubCity-Admin SELECT policy keyed on a non-existent `recipient_id` column — corrected
      to `assigned_subcity_admin_id = auth.uid()` (Realtime honors RLS); (b) added `public.leads`
      to the `supabase_realtime` publication (without it, `postgres_changes` emits nothing).
      **Remaining:** apply the migration + confirm `NEXT_PUBLIC_SUPABASE_*` are set in the portal
      env; then submit a lead and watch it appear without refresh.
- [x] ✅ **3.2 SLA tracking + escalation.** `runSlaBreachCron` sets `sla_breached = true` +
      `escalated_at = NOW()` via `updateMany` for elapsed unbreached leads, and is now **scheduled**
      (every 15 min) via §5.1. Its notify step delivers over SMS now that §2.1 is wired.
- [ ] ⬜ **3.3 Showing-confirmation mechanism decision (§4.3).** Decide OTP vs the existing
      `client_confirmed`/`owner_confirmed` booleans and implement consistently across the
      showings screens and the mobile client. _(Product decision — deferred.)_

## Phase 4 — Media pipeline (§5.6)

- [x] ✅ **4.1 R2 decision — recorded as a Supabase-Storage deviation.** Decision documented in
      `docs/adr/0001-media-storage-supabase-vs-r2.md` (Accepted): stay on Supabase Storage
      because the whole pipeline is Supabase-native — signed direct uploads (`media.ts`,
      `owner-media.ts`), guest server-side uploads (`submit-media.ts`), the DB-webhook
      `watermark-image` Edge Function, and the image-transform CDN (`public/images.ts`,
      `next.config` `remotePatterns`). The ADR supersedes the §5.6/§5.7 R2 mandate and records
      concrete **revisit triggers** (egress cost, multi-region/CDN, moving transforms to edge
      compute). Integrity that R2 lifecycle rules would have given us is instead enforced by §4.2.
- [x] ✅ **4.2 Upload reconciliation (§6.4).** Added a daily reconciliation cron
      (`packages/api/src/cron/media-reconcile.ts`, route `api/cron/media-reconcile`, `vercel.json`
      `0 5 * * *`, advisory lock 2008, exported as `@Gezalink/api/cron/media-reconcile`). It diffs
      Supabase Storage against the DB in three passes: (1) **broken media/documents** — DB rows
      (`ListingMedia`, ownership/identity verifications, legal docs) whose object is missing are
      reported + logged (never auto-deleted — data-loss is an incident); (2) **orphan objects** —
      unreferenced objects in *media* folders are reaped only past a 24h grace window (in-flight
      uploads untouched; document folders never swept); (3) **watermark retry** — see §4.3.
      **Block-approval enforced:** `approveListing` now re-confirms the verified ownership document
      is still present in storage for `tier_2_premium` before going live (fail-closed
      `storageObjectExists`), closing the gap where the file is deleted between ownership approval
      and final approval. `approveOwnership` refactored onto the same shared `storage.ts` helper
      (now an exact-name match, stricter than the old substring check).
- [x] 🔎 **4.3 Watermark job — verified + hardened.** Confirmed the flow: the
      `supabase/functions/watermark-image` Edge Function fires on the `listing_media` INSERT webhook,
      composites `PLATFORM_NAME` + `karta_id` via `sharp`, writes `watermark_status = applied` +
      `watermarked_url`, and marks `failed` (with an audit row) on error; public surfaces
      (`public/search`, `map`, `listing-detail`) read `watermarked_url` through the image CDN.
      **Hardened:** the reconciliation cron re-submits rows stuck in `pending` >30 min or in
      `failed` (bounded to 25/run) by resetting to `pending` and directly invoking the Edge Function
      (a status reset alone won't re-fire the INSERT webhook). **Ops note:** the INSERT webhook →
      `watermark-image` binding and the function's `PLATFORM_NAME`/service-role secrets are
      configured in the Supabase dashboard (not in-repo); confirm they're wired in prod.

## Phase 5 — Lifecycle & governance

- [x] ✅ **5.1 Schedule the crons.** `apps/portal/vercel.json` now schedules the jobs (originally
      7; **11 today** — the snapshot at the top of this file is the current authoritative list):
      notifications + sla-breach + showing-reminder `*/15`, contact-attempt-expiry + mirror-to-r2
      `*/5`, notify-saved-searches + boost-expiry hourly, and
      listing-lifecycle/fomo-closeout/lease-renewal/media-reconcile daily. Created the two missing route handlers
      (`api/cron/sla-breach`, `api/cron/notify-saved-searches`) mirroring the existing pattern
      (advisory lock + `isAuthorizedCron`), and exported their functions from `@Gezalink/api`
      (`./cron/sla-breach`, `./cron/notify-saved-searches`). Reconciled the auth mismatch: every
      route uses `isAuthorizedCron()` (`apps/portal/lib/cron-auth.ts`) accepting **both**
      `x-cron-secret` and Vercel Cron's `Authorization: Bearer <CRON_SECRET>`. tsc clean.
      **Deploy caveats:** sub-daily schedules require a Vercel **Pro** plan (Hobby = daily only);
      set `CRON_SECRET` in the Vercel project env. (This also satisfies the §3.2 SLA-breach cron.)
- [x] ✅ **5.2 Boost governance (§6.6).** **Per-subcity cap:** added runtime-configurable
      `SystemConfiguration.boost_cap_per_subcity` (default 10; `0` disables boosting) via migration
      `20260704140000_phase5_boost_cap_per_subcity`, surfaced in the System Config screen
      (`SystemConfigForm` + `updateSystemConfig`). Enforced at the true activation point
      (`boostListing`, `listings.ts`): inside the tx it takes a **transaction-scoped advisory lock
      keyed on the subcity** (`pg_advisory_xact_lock(hashtext(sub_city_id))`) so the
      count-then-activate check is race-free, counts active-boosted listings in the subcity, and
      rejects with the new `BOOST_CAP_REACHED` (409) code when at/over cap. Owner-side
      `requestBoost` (`owner-lifecycle.ts`) gets a **soft pre-check** so requests that could never
      be activated aren't queued. Boost activation now also writes an `AuditLog`
      (`note: 'boost_activated'`), matching the "boost activation affects Featured ordering" audit
      requirement. **Tie-break ordering:** *derived* from boost purchase time — no `priority_rank`
      field needed. Featured section (`getFeaturedListings`) already ordered by `boosted_at desc`;
      extended the same deterministic tie-break to general search (`buildOrderBy`) and
      similar-listings (`listing-detail`): `is_boosted desc → boosted_at desc → activated_at desc`.
      **Remaining (ops):** apply the migration to the live DB (blocked by §0.2 baseline) and seed
      the `SystemConfiguration` row so the cap is explicit rather than the code fallback.
- [ ] 🟡 **5.3 Anti-leak broker scoring (§6.7).** `performance_rating` updates on each close,
      but nothing computes the **lead/showing → close conversion ratio** to auto-adjust rating
      or set `compliance_flag`. Add a periodic job that flags suspiciously low conversion.
- [x] ✅ **5.4 Lease renewal engine (§2.7.1).** Verified the lifecycle and **closed the `lapsed`
      gap**. Auto-create on rental close ✓; `processLeaseRenewalCron` does `upcoming → notified`
      (+ in-app notify to tenant & closing SubCity Admin) ✓; `renewLease` does `→ renewed` (+
      spawns the next term) ✓. The `→ lapsed` transition was **only in an orphaned, never-scheduled
      `executeRenewalCron`** — folded it into the real cron as a Step-0 `updateMany`
      (`lease_end < now AND renewal_status NOT IN (renewed, lapsed) → lapsed`), run **before** the
      notify pass so an already-expired lease isn't sent a pointless reminder; added a `lapsed`
      count to the result. Removed the dead `executeRenewalCron` to stop the two implementations
      drifting. Notify step delivers via the Phase-2 in-app dispatcher.
- [x] ✅ **5.5 Listing 30/60 + FOMO + cache invalidation.** **Verified mechanics:** 30-day
      `is_demoted`, 60-day `deleted_at` soft-delete (active-only guard so rented/sold are never
      reaped), Day-27/57 warnings, `renewListing` clears `is_demoted` + bumps `last_renewed_at`
      (§5.3) ✓; `fomo-closeout` flips `rented|sold` past `expires_at` → `closed`+non-public ✓.
      *(Note: deal-close sets the FOMO window to a hard-coded 7 days and ignores the
      `SystemConfiguration.fomo_duration_days` knob (default 5) — flagged, left to the money-close
      pipeline owner.)* **Implemented §5.7 cache invalidation:** cached public surfaces are the
      homepage ISR + `unstable_cache` aggregates (browse/detail are `force-dynamic`). Tagged those
      fetchers (`public-web/src/lib/public-listings.ts`) with shared tags
      (`@Gezalink/api/cache-tags`), added an on-demand **`/api/revalidate`** endpoint in public-web
      (secret-gated, whitelisted tags), and a best-effort cross-app trigger
      (`revalidatePublicCache`, no-op when `PUBLIC_WEB_URL` unset) wired into **approval, rejection,
      renewal, boost, close** actions and **listing-lifecycle, fomo-closeout, boost-expiry** crons
      (+ config changes). **Remaining (ops):** set `PUBLIC_WEB_URL` (portal env, points at
      public-web) and `REVALIDATE_SECRET` (shared; falls back to `CRON_SECRET`).

## Phase 6 — Quality & correctness

- [x] 🟡 **6.1 Tests.** _Test harness + pure-logic unit tests done; DB-bound suites remain._
      Stood up **Vitest** in `packages/api` (`vitest.config.ts`, `test` script wired into
      `turbo run test`). **24 passing unit tests** across the money-critical + trust-boundary pure
      modules: `commission.test.ts` (the flagship — `computeCommissionSplit` math, **sum-to-100**
      enforcement, ROUND_HALF_UP boundary, string/number/Decimal inputs, large-price precision),
      `errors.test.ts` (`appError` code→status map, `ok`/`err` contract), `sanitize.test.ts`
      (`stripHtml`/`sanitizeText` XSS stripping, coordinate + phone + MIME/magic-byte validation).
      Tests import modules **directly** (never the `index.ts` barrel) so no `server-only`/Next/Prisma
      is pulled into the Node runtime. **Remaining:** the payout state machine (idempotency/
      atomicity), dispute ledger writes, RBAC/RLS scoping, and the deal-close integration test all
      need a **Postgres test harness** — the §6.2 CI already provisions a Postgres service the
      integration suite can target.
- [x] 🟡 **6.2 Portal CI.** Added `.github/workflows/portal-ci.yml` (triggers on pushes to `main`
      + PRs touching `apps/**`/`packages/**`/`prisma/**`). **`quality` job:** `pnpm install`
      → `lint` → `type-check` → `test` → `build` for the whole workspace (portal + public-web +
      api), with placeholder build env. **`migrations` job:** spins up a Postgres 16 service and
      runs `prisma validate` → `migrate deploy` → `migrate status` (the Phase 0.2 "reproducible
      deploy" gate). **Known-red until prerequisites land:** `type-check`/`build` currently fail on
      the **pre-existing mid-flight Phase 3.3 showing-OTP errors** (`showings.ts` `verification_code`,
      `ShowingDetail.tsx`) rooted in the **schema root/copy drift** (canonical `prisma/schema.prisma`
      is ahead of the `packages/database` copy that `prisma generate`/`migrate` actually use); and
      the `migrations` job only covers the database-package migration set until that drift and the
      §0.2 baseline are reconciled. CI is wired correctly and will go green once those are resolved.
- [x] ✅ **6.3 Observability & alerting.** **Extended Sentry to the portal:** added
      `apps/portal/sentry.server.config.ts` + `sentry.edge.config.ts` (Ethiopian-phone PII scrub in
      `beforeSend`, mirroring public-web) and `apps/portal/src/instrumentation.ts` (`register()` +
      `onRequestError`), plus `@sentry/nextjs` to the portal deps — so server actions, route
      handlers, and crons now report. **Shared helper** `@Gezalink/api/observability`
      (`reportError` / `reportAlert`): safe no-ops when Sentry is uninitialized, tag by
      `area`/`action`, and **scrub phone numbers from message + every context field** (defense in
      depth over the app `beforeSend`, which only covers exception values / request bodies).
      **Wired alerts on:** (a) **notification retry-exhaustion** — `processNotificationRetries`
      raises a Sentry alert when a log hits `alert_sent`, independent of the Telegram fan-out that
      can itself fail; (b) **payout failures** — the unexpected-`INTERNAL` catch paths of
      `confirmDealPayment`, `settlePayout`, `rejectPayout`, `approvePayout` (business-rule guards are
      not alerted); (c) **reconciliation mismatches** — `runMediaReconcileCron` alerts when broken
      media/document references are found. **Optional follow-up:** wrap the portal `next.config`
      with `withSentryConfig` for source-map upload (needs `SENTRY_AUTH_TOKEN`); runtime capture
      already works without it. Requires `NEXT_PUBLIC_SENTRY_DSN` in the portal env.

## Phase 7 — Release & ops

- [ ] ⬜ **7.1 Caching strategy (§5.7).** Apply Next.js CDN/edge caching + tagged revalidation
      to browse/search and media, invalidated on the events in §5.7.
- [ ] ⬜ **7.2 Security & limits hardening.** Env/secrets audit, rate-limit coverage on all
      mutating admin actions, CSP/headers review (mirror public-web), DB backups + restore
      drill.
- [ ] ⬜ **7.3 Production data seed & runbook.** Seed `SystemConfiguration`, `CommissionSetting`
      (×4), cities/subcities, and the founding super admin; document the deploy + migration
      runbook and the cron schedule.

---

## Out of scope for the portal (owned elsewhere)

Tenant-facing browse/lead/auth flows (public-web + `marketplace-app`), the mobile OTP delivery
config (mobile `TO_BE_IMPLEMENTED.md` B1), and the tenant favorites/showings UX. The portal
should surface and administer the data these produce, not re-implement their capture.
