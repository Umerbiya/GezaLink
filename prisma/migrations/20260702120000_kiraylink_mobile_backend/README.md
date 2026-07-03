# Reconciling the mobile backend migration

`migration.sql` here folds in the DB objects the mobile app added on 2026-07-02
(originals under `marketplace-app/db/*.sql`). **Everything is already deployed** to the
shared Supabase project and every statement is idempotent.

## Fold it into Prisma

Because it's already applied, mark it applied without re-running:

```bash
prisma migrate resolve --applied 20260702120000_kiraylink_mobile_backend
```

(Running it via `prisma migrate deploy` is also safe — it's idempotent — but see the
drift warning below first.)

## Contents

- `handle_new_user()` + `on_auth_user_created` trigger (profiles auto-created on signup)
- `saved_searches` table + RLS/policies/grants; RLS/policies/grants for `user_favorites`
- Anon PII lockdown on `profiles` (column-level grant — no `phone_number`)
- `mobile_listings` / `mobile_listing_media` read-only views (+ anon/authenticated grants);
  `owner_phone` is gated below the anti-leak threshold
- `lead_submission_log` table (velocity limiting) — the **only** new plain table, so it is
  also added to `schema.prisma` (model `LeadSubmissionLog`)
- `submit_lead(...)` RPC (8-arg) + execute grant

Views, functions, triggers, RLS policies and grants are **not** expressible in the Prisma
schema, so they live only in this SQL migration — that's expected.

## ⚠️ Pre-existing migration drift (NOT caused by the mobile work — please baseline)

`prisma migrate status` on the shared DB shows the migrations **folder** and the applied
`_prisma_migrations` **history** disagree (the folder appears to have been squashed/rewritten
without resetting the DB):

- **In folder but NOT applied (pending):** `20260611000000_listing_source_immutable`,
  `20260613000000_enable_pgcrypto`, `20260613000001_broker_manager_immutable`,
  `20260613000002_listing_lifecycle_triggers`, `20260613000003_media_pipeline`,
  `20260613000004_notification_retry_fields`, `20260613000005_rls_policies`,
  `20260701000001_listing_media_sort_order`
- **Applied but NOT in folder:** `20260607032200_init_marketplace_and_ledgers`,
  `20260610000000_add_geography_and_subcity_admin`, `20260610000001_update_user_role_enum`,
  `20260610000002_fix_local_broker_profiles`, `20260613000004_lead_sla_cron`,
  `20260613120000_add_watermark_webhook`, `20260627165005_user_favorites_lead_fields`,
  `20260630000000_add_bank_fields_to_subcity_admin`

`prisma migrate deploy` will refuse to run until this is reconciled (baseline the DB / use
`migrate resolve` for the history-only ones). This is independent of the mobile changes.

### `listing_media.sort_order`

Missing on the live DB **only because the pending migration
`20260701000001_listing_media_sort_order` was never applied** — apply it (don't add the
column by hand, or it will collide with that migration). The mobile app does **not** depend
on `sort_order`.

## Seed / demo data

Not in any migration. The 6 sample listings + media + coords + the Bole SubCity routing
phone live in `marketplace-app/db/2026-07-02-listings-public-read-and-seed.sql` (and the
A4 coord updates) as **demo data** — replace with real portal-created listings for prod.
