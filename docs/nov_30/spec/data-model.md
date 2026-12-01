# Spec: data model and migration

The source of truth is the model list in `packages/database/prisma/schema.prisma` (143 models and enums as of 2026-11-30) and the live row counts in `infra/postgres/extracted/table-rowcounts.txt`.

## 1. Table fate

### Kept (unchanged or lightly changed)

| Table | Change |
|---|---|
| `profiles` | `role` → new enum. Add `account_type`, `status`. Drop `is_owner`, `assignment_status` (after the auth projection is moved to `status`), `identity_verification_status` / `identity_verified_at` (now derived from `verifications`). Drop every v1 relation. |
| `ba_user`, `ba_session`, `ba_account`, `ba_verification`, `ba_jwks` | unchanged (Better Auth) |
| `cities`, `sub_cities` | drop the routing and ops columns (R5). On the live schema that is only `cities.anti_leakage_threshold_etb`: `sub_cities.subcity_phone_number` and the chat-link columns do not exist (S2.1) |
| `listings` | new status enum. Add `published_at`, `ranked_at`, `neighborhood`, `agent_display_name`, `category` (generated from property_type). Drop `listing_tier`, `is_public`, `is_boosted`, `boosted_at`, `listing_source`, `is_high_value`, `ownership_verification_*`, `is_demoted`, `last_verified_at`, `last_owner_contact_at`, `reverification_flagged_at`, `sourcing_admin_id`, `local_broker_id`, `is_single_unit` |
| `property_metadata`, `listing_media` | unchanged. Add `phash` to `listing_media` |
| `listing_reports` | kept (R9). `status` values reviewed, `resolved_by` → moderator |
| `saved_searches`, `user_favorites`, `recently_viewed` | unchanged |
| `in_app_notifications`, `notification_logs`, `push_subscriptions`, `device_push_tokens` | unchanged |
| `audit_logs` | `AuditAction` enum rewritten for v2 actions. Old rows keep their text value (the column becomes text + CHECK, so old values stay readable) |
| `system_configuration` | append-only versioning kept. Drop the brokerage knobs (anti-leakage threshold, commission, reserve window, lease lead, budget band, variance tolerance, counter cap moves to the offers config). Add the billing, moderation, badge and rate-limit knobs listed in the specs |
| `workflow_transitions`, `workflow_guard_mode`, `workflow_transition_violations` | mechanism kept. v1 rows deleted, v2 state machines seeded |
| `offers`, `offer_events` | **rebuilt** (spec `engagement.md` §2). Old rows go to the archive. The 3 live offers are not carried over (their requirement and customer context no longer exists) |
| `identity_verifications` | replaced by `verifications` (approved rows migrated) |

### New

`agency_profiles`, `verifications`, `listing_price_history`, `listing_revisions`, `listing_moderation_checks`, `listing_events`, `listing_daily_stats`, `profile_activity_stats`, `catalog_products`, `catalog_prices`, `plans`, `orders`, `order_items`, `payments`, `payment_receipts`, `company_bank_accounts`, `invoices`, `entitlements`, `entitlement_ledger`, `subscriptions`, `listing_boosts`, `conversations`, `conversation_participants`, `messages`, `user_blocks`, `viewings`, `contact_reveals`, `notification_templates`, `notification_preferences`, `feature_flags`.

### Archived to `archive_v1`, then dropped from `public`

`customers`, `customer_contacts`, `customer_phone_otps` (added in S2.1: a customer-side table the first list missed), `property_requirements`, `requirement_areas`, `requirement_advisor_events`, `requirement_listings`, `inquiries`, `activities`, `follow_ups`, `on_behalf_actions`, `lister_verification_tasks`, `showing_requests`, `calendar_slots`, `disputes`, `listing_transactions`, `agreement_code_batches`, `agreement_codes`, `agreements`, `agreement_events`, `reservation_conflicts`, `invoices` (v1, renamed `archive_v1.invoices_v1`), `transaction_ledger_entries`, `payments` (v1 → `payments_v1`), `ledger_adjustments`, `payout_requests`, `lease_contracts`, `commission_rules`, `commission_rule_proposals`, `company_payment_accounts`, `listing_reservations`, `listing_promotions`, `listing_boost_records`, `boost_packages`, `boost_bank_accounts`, `staff_assignments`, `intake_city_assignments`, `city_admin_profiles`, `city_finance_profiles`, `subcity_admin_profiles`, `advisor_profiles`, `local_broker_profiles`, `broker_applications`, `ownership_verifications`, `legal_documents`, `offer_guest_tokens`, `offers` (v1), `offer_events` (v1), `legacy_record_map`, `legacy_crm_archive`.

Name clashes (`invoices`, `payments`, `offers`, `offer_events`) are handled by renaming the v1 tables *in the archive* (`*_v1`) **before** creating the v2 tables in the same migration.

### SQL surface to drop

All `SECURITY DEFINER` functions, triggers, views and RLS policies that reference archived tables. That is the brokerage core (`_transition_requirement`, `_transition_showing`, `_transition_customer`, `_assign_requirement_advisor`, `_link_customer_profile`, `close_broker_deal_v2`, the agreement and deal functions, `_open_reservation` / `_release_reservation` / `_extend_reservation`, `_set_listing_deal`, and every `*_broker_*` RPC, among others). The list is computed in Stage 2.1 from `infra/postgres/extracted/functions-index.txt` by a dependency query (`pg_depend` plus a text search of function bodies), then **reviewed by hand** before the drop migration is written. Functions that are kept are rewritten against v2: `listing_is_discoverable()` (status `active` or `under_offer`, not deleted), `listing_accepts_offers()` (status `active`), the `mobile_listings` view (new badge columns, `deal_*` columns removed after the mobile compatibility window), and the realtime notify triggers.

## 2. Key v2 Prisma sketches

```prisma
model AgencyProfile {
  profile_id     String   @id @db.Uuid
  profile        Profile  @relation(fields: [profile_id], references: [id], onDelete: Cascade)
  business_name  String
  slug           String   @unique
  logo_key       String?
  cover_key      String?
  about_en       String?
  about_am       String?
  office_address String?
  sub_city_id    String?  @db.Uuid
  office_phone   String?
  website        String?
  languages      String[]
  license_number String?
  created_at     DateTime @default(now()) @db.Timestamptz(6)
  updated_at     DateTime @updatedAt @db.Timestamptz(6)
  @@map("agency_profiles")
}

model Verification {
  id            String             @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  profile_id    String             @db.Uuid
  kind          VerificationKind
  status        VerificationStatus
  document_type String?
  document_no   String?
  evidence_keys String[]           // private bucket
  expires_on    DateTime?          @db.Date
  reviewed_by   String?            @db.Uuid
  reviewed_at   DateTime?          @db.Timestamptz(6)
  reason_code   String?
  note          String?
  created_at    DateTime           @default(now()) @db.Timestamptz(6)
  @@index([profile_id, kind, status])
  // partial unique: one submitted per (profile, kind); one approved per (profile, kind)
  @@map("verifications")
}

model Entitlement {
  id                     String            @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  user_id                String            @db.Uuid
  kind                   EntitlementKind   // listing_slot | boost_premium | boost_featured | refresh
  category               ListingCategory?  // residential | commercial | land (listing_slot only)
  duration_days          Int?
  source                 EntitlementSource // order | subscription | grant | migration | credit
  source_order_item_id   String?           @unique @db.Uuid
  subscription_id        String?           @db.Uuid
  status                 EntitlementStatus // available | consumed | expired | revoked
  consumed_by_listing_id String?           @db.Uuid
  consumed_at            DateTime?         @db.Timestamptz(6)
  valid_until            DateTime?         @db.Timestamptz(6)
  created_at             DateTime          @default(now()) @db.Timestamptz(6)
  @@index([user_id, kind, status, valid_until])
  @@map("entitlements")
}
```

The other new tables follow the column lists in `monetization.md` and `engagement.md`. They are written out in full when they are implemented (one migration per phase, see the implementation plan).

### Constraint checklist (applied in every new migration)

- Every status column: enum, plus the guard trigger, plus seeded `workflow_transitions`.
- Every money column: `Decimal(15,2)` and `CHECK (amount >= 0)`, except refund rows.
- Every FK from a child to `listings` or `profiles`: an explicit `ON DELETE` (cascade only for owned children such as media and messages; restrict for financial rows).
- Financial tables (`orders`, `order_items`, `payments`, `invoices`, `entitlement_ledger`) are **append or transition only**: no `DELETE` grant to `authenticated`, and corrections are made as new rows.
- RLS enabled on every new table, so an accidental bare `service_role` read is caught by the `rls-tables.txt` drift check.

## 3. Migration authoring rules

- Prisma migrations live in `packages/database/prisma/migrations/`. Each phase lands one dated migration plus an `infra/postgres/extracted/` re-extraction.
- A fresh database must still build from `roles.sql` + `migrate deploy` (CI on Postgres 17).
- **Never run Prisma CLI against the root `.env` for anything except a deliberate `migrate deploy`.** The root `.env` points at production (memory: *prisma-cli-targets-production*). Rehearse every destructive migration on the dev replica (`infra/scripts/build-dev-replica.sh`) first.
- Stage 2's archive migration is followed by a **new baseline** (`infra/scripts/generate-baseline.sh`), and the pre-v2 migrations move to `migrations_archive/` (the same procedure as P2.6).

## 4. Row mapping (Stage 2.3 script `infra/scripts/v2-migrate-data.sql`)

| Source | Target | Rule |
|---|---|---|
| `profiles.role = super_admin` | `role = admin` | R8 |
| `city_admin` | `moderator` | R8 |
| `city_finance` | `finance` | R8 |
| `subcity_admin`, `intake_agent`, `advisor` | `user`, `account_type = NULL` | staff access removed, audit row written, email sent |
| `local_broker` | `user`, `account_type = agency` | `agency_profiles` row from `local_broker_profiles` (business name = company name or full name, slug generated). The broker is notified that partner-app is gone and the main app is now used |
| `tenant` with `is_owner = true` or with listings | `user`, `account_type = individual` | |
| `tenant` otherwise | `user`, `account_type = NULL` | |
| `assignment_status = revoked` | `status = suspended` | |
| `identity_verifications` approved | `verifications(kind identity, approved)` | the reviewer is kept if present |
| phone verified in Better Auth (`ba_user.phoneNumberVerified`) | `verifications(kind phone, approved)` | |
| `listings.status`: `active` | `active`, plus a `migration` slot entitlement consumed by it, `expires_at = cutover + grace` | D16 |
| `under_offer`, `reserved` | `active` | the v1 offer context is archived |
| `draft` | `draft` | |
| `pending_verification` | `pending_review` | goes to the moderator queue with an auto-check run |
| `rented`, `rented_outside_platform` | `rented` | |
| `sold`, `sold_outside_platform` | `sold` | |
| `expired` | `expired` | |
| `closed`, `unavailable`, `temporarily_closed` | `paused` if they have an owner, otherwise `archived` | reviewed by hand (small N) |
| `listings.price` + `listing_promotions` | `listing_price_history` | promotion price drops become history rows |
| `listing_boost_records` (approved, not expired) | `listing_boosts(kind featured)` + a `migration` entitlement | 1 row today |
| `boost_bank_accounts` ∪ `company_payment_accounts` | `company_bank_accounts` (deduplicated by account number) | |

**Verification of the migration:** `infra/scripts/verify-v2-migration.sh` prints before and after counts per mapping row and fails on any profile or listing that ended up unmapped. It runs on the replica first, and the output is attached to `stage_2_status.md`.
