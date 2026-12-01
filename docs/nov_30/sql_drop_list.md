# v2 SQL drop list (S2.1)

**Status: waiting for your review.** S2.1 is not marked done until you have been through this list (decisions in §A). Nothing has been applied anywhere: the analysis ran on a throwaway database on the local dev container, and the DROP plan was rehearsed inside a transaction that was rolled back.

Inputs: `docs/nov_30/spec/data-model.md` §1 (table fate), `docs/nov_30/implementation_plan/stage-2-data-model.md` §S2.1, `spec/removal-inventory.md` §5 (the RPC groups).

## How this was produced

| What | Where |
|---|---|
| The analysis (catalog queries, `pg_depend`, body text search, call graph, consistency checks, the DROP plan, the rehearsal) | `infra/scripts/v2-sql-dependencies.sh` + `v2-sql-dependencies.sql` |
| **The hand-reviewed verdicts** (one line per decision, with a reason) | `infra/scripts/v2-sql-verdicts.tsv` |
| This file's generated half (everything after §A) | rewritten by the script between the two markers; do not edit it by hand, edit the verdicts file and re-run |

```bash
# the database: a current replica built beside the stale one (see "The replica" below)
export V2_DEP_DATABASE_URL=postgres://gezalink:devpassword@localhost:55432/gezalink_s21
infra/scripts/v2-sql-dependencies.sh --check       # fails if any object has no verdict or a keep depends on a drop
infra/scripts/v2-sql-dependencies.sh --rehearse    # rewrites the generated half, runs the plan in a rolled-back transaction
```

The script never runs against production: local hosts only, no default URL, the database must still be the v1 schema, and the whole session is one transaction that always rolls back (it creates TEMP tables only).

**It fails closed.** An object without a verdict, a verdict line that matches nothing, a `keep` that calls a `drop`, a `keep` that names an archived table or a dropped column, a `keep` view over a dropped view, and a `keep` trigger on a dropped function are all errors. Each was shown to fire against a deliberately broken copy of the verdicts file (11 problems reported), and the broken copy was then discarded.

**The rehearsal found a real defect in its own first plan.** The first plan dropped `listing_current_deals` while `mobile_listings` still read it, and 3 of 49 statements failed (`views`, then `tables` and `types` as knock-ons). That is why `mobile_listings` is a `rewrite` in **S2.2** and not only S2.4 (decision 2 below). The plan in §11 now runs 49/49, tables 77 → 27, functions 206 → 72, and the live post-plan scan of "what still names something removed" equals the static §10 list exactly.

**Vocabulary.** `drop`, `rewrite`, `keep`, as in the plan. A `rewrite` of a compatibility-window RPC means "same signature, body raises `gone_upgrade_required`" (the 410 stubs of S2.2 step 4).

## The replica

The long-lived dev replica (`localhost:55432/gezalink`) is stale (September schema, no Better Auth; already recorded in `stage_0_status.md`), and rebuilding it in place would discard the S0.2 rehearsal state. I built a **second database in the same container**, `gezalink_s21`, with `infra/scripts/build-dev-replica.sh` (`DEV_DATABASE_URL` pointed at it), leaving `gezalink` untouched. Two things about that script, neither fixed beyond the first:

- **Fixed** (`tr -d '-:TZ'`, which this coreutils reads as an option, so the script died computing its cutoff): now `tr -d ':TZ-'`. One token.
- **Not fixed, worked around by hand.** The script re-applies every migration dated after `EXTRACTION.txt`'s `extracted_at_utc` (2026-10-21T06:56Z), but the checked-in dump already contains everything up to `20261025100000_settle_leftovers` (verified: the three-argument `listing_is_discoverable`, the `guest_offer_*` enum values, the 24 h TTL default are all in it), so it failed on the first duplicate. I applied only the two `20261130*` migrations (S0.2 feature flags) by hand and recorded all 29 migrations. The cutoff should come from the dump's contents or a refreshed `EXTRACTION.txt`; that belongs to the S2.5 baseline work.
- The database holds **schema only**. Row counts in §2 are production's, from `table-rowcounts.txt` (2026-10-21).
- This script never reads production, so **drift between the extracted schema and production is not checked here.** Re-run it against a freshly extracted replica during the S2.6 pre-flight; it takes seconds.

## A. Decisions for you

Each is a place where the plan, the spec and the code disagree or where a verdict is a judgement call. The default I used is stated; tell me if any should change.

1. **`customer_phone_otps` is in neither of the spec's lists.** It is a customer-side table (guest phone OTPs), so I archived it with the rest (`drop`, S2.2). The spec lists 49 archived tables; this is the 50th.
2. **`mobile_listings` changes in S2.2, not only S2.4.** It reads `listing_current_deals`, which reads `listing_promotions` (archived), so the view must change before the table can go. I made `deal_price` and `deal_expires_at` typed NULLs (same columns and types, so marketplace-app v1 keeps selecting them). Consequence: v1 builds stop showing struck-through price drops from the cut-over on. S2.4's "keep `deal_*` until the window ends" still holds; the values just stop being real. The view is then rewritten twice more (S2.3 for the dropped columns it selects, S2.4 for badges).
3. **22 compatibility RPCs become 410 stubs at the S2.2 cut-over**, regardless of how many builds still call them. `MOBILE_MIN_VERSION_MARKETPLACE` is still not raised (open since S1.1), and S2.6 would deploy S2.2. I suggest S2.6 waits for the bump and for a clean `infra/scripts/v1-endpoint-usage.sh` reading; say if you want a different gate. `get_broker_status` stays alive (rewritten to return `application_status: null`) because marketplace-app's auth bootstrap still calls it.
4. **S2.2 and S2.3 must ship in one production deploy.** S2.2 archives `staff_assignments`, but `packages/api/src/role-assignment.ts`, `dashboard.ts` and `users.ts` still read or write it until S2.3 moves the auth projection to `profiles.status`. `trg_profile_staff_assignment` (on `profiles`) has to go in S2.2 or every `UPDATE profiles` fails after the archive. S2.6 already says "archive + core"; §10 lists everything that is broken in between, so a replica rehearsal of S2.2 alone knows what to expect.
5. **`_cfg` is a rewrite (S2.3), not a keep.** Its whitelist is nine v1 keys; eight are `system_configuration` columns S2.3 drops (only `offer_counter_cap` survives). The v2 keys arrive with their stages.
6. **Nine `system_configuration` columns are marked `drop` on my judgement, not the spec's.** The spec names the anti-leakage threshold, reserve window, lease lead, budget band and variance tolerance. I added `fomo_duration_days`, `contact_attempt_ttl_hours`, `intake_sla_minutes`, `requirement_expiry_days`, `intake_abandon_days`, `offer_reminder_hours`, `offer_ghost_hours`, `ghost_exit_calls`, `ghost_exit_days` (each says "confirm" in the verdicts file). Left alone on purpose: `call_center_phone` / `call_center_working_hours` (CLAUDE.md: permanent name), `company_telegram` / `company_whatsapp`, `boost_cap_per_subcity` (Stage 4 decides), `offer_counter_cap` (moves to the offers config).
7. **`trg_listing_unavailable_cascade` is dropped in S2.2.** It cascades a listing closing into offers, requirements and showings, all archived. Until S3.1 / S5.2 add the v2 behaviour in module code, closing a listing cascades into nothing (there is nothing to cascade into).
8. **Spec drift: `sub_cities.subcity_phone_number` and the chat-link columns do not exist** on the live schema (spec §1, R5). The only ops column on `cities` is `anti_leakage_threshold_etb` (included). Nothing to do except correct the spec.
9. **`handle_new_user()` and the `auth.users` trigger are dropped in S2.3**, not S2.2: they do not depend on an archived table, only on columns S2.3 drops. Verified, not assumed: `packages/auth/src/identity.ts` already creates profiles in TypeScript and records that the self-hosted target dropped the trigger. Production still has both.
10. **Grants.** Only `offers` and `offer_events` give `authenticated` anything (`SELECT`, through the two policies, §4). Every other archived table is `service_role` only. S2.2's `CREATE TABLE archive_v1.x AS TABLE public.x` copies neither ACLs nor policies, so the archive starts closed.
11. **What this does not prove.** The replica has no rows, so nothing here exercises data (the archive copy, row counts, the `*_v1` renames). The rehearsal proves the *order and completeness* of the drops; the archive migration's behaviour on data is S2.2's rehearsal.

### What I found that the plan did not say

- The listing and `profiles` triggers are the dangerous part of the order, not the tables: `trg_listing_deal_below_price`, `trg_listing_unavailable_cascade` and `trg_profile_staff_assignment` sit on **kept** tables and call archived ones, and `trg_listing_transition_guard` / `trg_set_listing_high_value` must stay or go for different reasons (§5).
- Only **two foreign keys** leave kept tables for archived ones (`listings.local_broker_id`, `listings.sourcing_admin_id`); they must be dropped before the tables (§6).
- `listing_is_discoverable` / `listing_accepts_offers` change in **S2.3** (they lose `p_is_public` before that column drops), not only S2.4; `packages/api/src/listing-visibility.ts` and its parity test follow.
- Of the 206 functions, **134 are dropped by S2.2**, 4 more by S2.3, **36 are rewritten** (25 of them, §10, are broken from the S2.2 cut-over until fixed) and 32 are kept.

<!-- BEGIN GENERATED: infra/scripts/v2-sql-dependencies.sh -->












































































































Source: `gezalink_s21`, PostgreSQL 17.11 (Debian 17.11-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit. 77 tables, 5 views, 206 functions, 48 triggers, 6 policies in `public`. Row counts are production's, from `infra/postgres/extracted/table-rowcounts.txt` (the replica holds schema only).

## 1. Summary

| Object class | drop | rewrite | keep | total |
|---|---:|---:|---:|---:|
| tables | 51 | 0 | 26 | 77 |
| views | 2 | 2 | 1 | 5 |
| functions | 138 | 36 | 32 | 206 |
| triggers | 43 | 0 | 5 | 48 |
| policies | 2 | 0 | 4 | 6 |
| foreign keys out of kept tables | 2 | 0 | 0 | 2 |
| enum types | 57 | 4 | 11 | 72 |
| columns (S2.3) | 33 | 0 | 0 | 33 |

`when` is the migration that acts on the object: **S2.2** is the archive migration; **S2.3** the core-schema migration (the object is tied to a column or enum S2.3 changes); **S2.4** the kept-SQL rewrite. Phases are comma-separated when an object is rewritten more than once.

## 2. Tables

Archived tables are copied to `archive_v1` (S2.2 step 2) before they are dropped from `public`. Columns: production rows (2026-10-21), indexes, foreign keys that leave the table, foreign keys from **kept** tables into it, triggers, policies, RLS, and the grants held by roles other than the owner (`ALL` = every privilege).

| Table | Verdict | When | Rows | Idx | FK out | FK in (kept) | Trg | Pol | RLS | Grants | Reason |
|---|---|---|---:|---:|---:|---:|---:|---:|:-:|---|---|
| `activities` | drop | S2.2 | 11 | 5 | 7 | 0 | 2 | 0 | yes | service_role:ALL | advisor activity log; archived |
| `advisor_profiles` | drop | S2.2 | 1 | 2 | 2 | 0 | 1 | 0 | yes | service_role:ALL | v1 staff profile; archived |
| `agreement_code_batches` | drop | S2.2 | 0 | 2 | 2 | 0 | 0 | 0 | yes | service_role:ALL | agreement codes; archived |
| `agreement_codes` | drop | S2.2 | 0 | 6 | 5 | 0 | 1 | 0 | yes | service_role:ALL | agreement codes; archived |
| `agreement_events` | drop | S2.2 | 0 | 2 | 2 | 0 | 0 | 0 | yes | service_role:ALL | agreements; archived |
| `agreements` | drop | S2.2 | 0 | 8 | 8 | 0 | 2 | 0 | yes | service_role:ALL | agreements; archived |
| `boost_bank_accounts` | drop | S2.2 | 3 | 1 | 0 | 0 | 0 | 0 | yes | service_role:ALL | rows migrate to company_bank_accounts in S4.1 |
| `boost_packages` | drop | S2.2 | 3 | 1 | 0 | 0 | 0 | 0 | yes | service_role:ALL | v1 boost catalog; replaced by catalog_products (S4.1) |
| `broker_applications` | drop | S2.2 | 1 | 4 | 1 | 0 | 0 | 0 | yes | service_role:ALL | partner onboarding; archived |
| `calendar_slots` | drop | S2.2 | 10 | 5 | 3 | 0 | 0 | 0 | yes | service_role:ALL | showing slots; archived |
| `city_admin_profiles` | drop | S2.2 | 1 | 1 | 2 | 0 | 1 | 0 | yes | service_role:ALL | v1 staff profile; archived |
| `city_finance_profiles` | drop | S2.2 | 1 | 2 | 2 | 0 | 1 | 0 | yes | service_role:ALL | v1 staff profile; archived |
| `commission_rule_proposals` | drop | S2.2 | 0 | 3 | 0 | 0 | 0 | 0 | yes | service_role:ALL | commission; archived |
| `commission_rules` | drop | S2.2 | 10 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | commission; archived |
| `company_payment_accounts` | drop | S2.2 | 0 | 2 | 1 | 0 | 0 | 0 |  | service_role:ALL | rows migrate to company_bank_accounts in S4.1 |
| `customer_contacts` | drop | S2.2 | 3 | 4 | 1 | 0 | 0 | 0 | yes | service_role:ALL | customer phone/email contact points; archived |
| `customer_phone_otps` | drop | S2.2 | 0 | 2 | 4 | 0 | 0 | 0 | yes | service_role:ALL | NOT IN THE SPEC LIST: guest-customer phone OTPs, a customer-side table, so archived with them (confirm) |
| `customers` | drop | S2.2 | 3 | 2 | 3 | 0 | 1 | 0 | yes | service_role:ALL | brokerage customer record; archived |
| `disputes` | drop | S2.2 | 0 | 4 | 3 | 0 | 0 | 0 | yes | service_role:ALL | deal disputes; archived |
| `follow_ups` | drop | S2.2 | 0 | 3 | 5 | 0 | 0 | 0 | yes | service_role:ALL | advisor follow-ups; archived |
| `identity_verifications` | drop | S2.3 | 0 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | kept in the spec table but replaced by verifications; S2.3 migrates the approved rows first, then drops it. No SQL object depends on it |
| `inquiries` | drop | S2.2 | 28 | 7 | 6 | 0 | 3 | 0 | yes | service_role:ALL | v1 inquiry funnel; archived |
| `intake_city_assignments` | drop | S2.2 | 2 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | call-centre scope; archived |
| `invoices` | drop | S2.2 | 1 | 4 | 2 | 0 | 1 | 0 | yes | service_role:ALL | v1 invoices; archived as invoices_v1 (name clash: v2 invoices is S4.7) |
| `lease_contracts` | drop | S2.2 | 0 | 5 | 4 | 0 | 0 | 0 | yes | service_role:ALL | lease/renewal; archived |
| `ledger_adjustments` | drop | S2.2 | 0 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | ledger; archived |
| `legacy_crm_archive` | drop | S2.2 | 42 | 2 | 0 | 0 | 0 | 0 | yes | service_role:ALL | provenance for pre-rewrite records; read-only in archive_v1 |
| `legacy_record_map` | drop | S2.2 | 69 | 4 | 0 | 0 | 0 | 0 | yes | service_role:ALL | provenance for pre-rewrite records; read-only in archive_v1 |
| `legal_documents` | drop | S2.2 | 0 | 5 | 2 | 0 | 0 | 0 | yes | service_role:ALL | deal documents; archived |
| `lister_verification_tasks` | drop | S2.2 | 1 | 3 | 4 | 0 | 0 | 0 |  | service_role:ALL | v1 verification task queue; replaced by verifications |
| `listing_boost_records` | drop | S2.2 | 1 | 4 | 5 | 0 | 0 | 0 | yes | service_role:ALL | v1 boosts; the live row becomes listing_boosts in S2.3 |
| `listing_promotions` | drop | S2.2 | 2 | 3 | 1 | 0 | 0 | 0 | yes | service_role:adrw | owner price drops; become listing_price_history rows in S2.3, so the data move reads archive_v1 |
| `listing_reservations` | drop | S2.2 | 0 | 4 | 3 | 0 | 0 | 0 | yes | service_role:adrw | v1 reserve; archived |
| `listing_transactions` | drop | S2.2 | 1 | 6 | 9 | 0 | 5 | 0 | yes | service_role:ALL | deal record; archived |
| `local_broker_profiles` | drop | S2.2 | 2 | 1 | 3 | 1 | 1 | 0 | yes | service_role:ALL | becomes agency_profiles in S2.3 (data move reads archive_v1) |
| `offer_events` | drop | S2.2 | 7 | 2 | 3 | 0 | 1 | 1 | yes | authenticated:r service_role:ALL | v1 offer events; archived as offer_events_v1 (name clash) |
| `offer_guest_tokens` | drop | S2.2 | 0 | 3 | 2 | 0 | 0 | 0 | yes | service_role:ALL | guest offer links; archived |
| `offers` | drop | S2.2 | 3 | 6 | 3 | 0 | 3 | 1 | yes | authenticated:r service_role:ALL | v1 offers; archived as offers_v1 (name clash: v2 offers is S5.2). The 3 live offers are not carried over |
| `on_behalf_actions` | drop | S2.2 | 0 | 4 | 3 | 0 | 0 | 0 | yes | service_role:ALL | staff acting for a guest; archived |
| `ownership_verifications` | drop | S2.2 | 0 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | replaced by verifications (S3.4) |
| `payments` | drop | S2.2 | 0 | 4 | 1 | 0 | 0 | 0 | yes | service_role:ALL | v1 payments; archived as payments_v1 (name clash: v2 payments is S4.2) |
| `payout_requests` | drop | S2.2 | 3 | 6 | 3 | 0 | 3 | 0 | yes | service_role:ALL | payouts; archived |
| `property_requirements` | drop | S2.2 | 6 | 7 | 9 | 0 | 4 | 0 | yes | service_role:ALL | requirement, the brokerage unit of work; archived |
| `requirement_advisor_events` | drop | S2.2 | 6 | 2 | 4 | 0 | 1 | 0 | yes | service_role:ALL | requirement child; archived |
| `requirement_areas` | drop | S2.2 | 0 | 1 | 2 | 0 | 0 | 0 | yes | service_role:ALL | requirement child; archived |
| `requirement_listings` | drop | S2.2 | 8 | 3 | 3 | 0 | 0 | 0 | yes | service_role:ALL | shortlist; archived |
| `reservation_conflicts` | drop | S2.2 | 0 | 3 | 4 | 0 | 0 | 0 | yes | service_role:ALL | reservations; archived |
| `showing_requests` | drop | S2.2 | 3 | 8 | 7 | 0 | 5 | 0 | yes | service_role:ALL | showings; replaced by viewings (S5.3) |
| `staff_assignments` | drop | S2.2 | 9 | 4 | 4 | 0 | 1 | 0 | yes | service_role:adrw | v1 per-role assignment; the auth projection moves to profiles.status in S2.3 (see section 10) |
| `subcity_admin_profiles` | drop | S2.2 | 2 | 1 | 2 | 1 | 1 | 0 | yes | service_role:ALL | v1 staff profile; archived |
| `transaction_ledger_entries` | drop | S2.2 | 5 | 3 | 2 | 0 | 0 | 0 | yes | service_role:ALL | ledger; archived |
| `_prisma_migrations` | keep |  | 108 | 1 | 0 | 0 | 0 | 0 |  | service_role:ALL | Prisma history |
| `audit_logs` | keep |  | 83 | 4 | 0 | 0 | 1 | 0 | yes | service_role:ALL | kept; AuditAction becomes text + CHECK in S2.3 |
| `ba_account` | keep |  | 23 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | Better Auth |
| `ba_jwks` | keep |  | 0 | 1 | 0 | 0 | 0 | 0 | yes | service_role:ALL | Better Auth |
| `ba_session` | keep |  | 0 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | Better Auth |
| `ba_user` | keep |  | 23 | 3 | 0 | 2 | 0 | 0 | yes | service_role:ALL | Better Auth |
| `ba_verification` | keep |  | 0 | 2 | 0 | 0 | 0 | 0 | yes | service_role:ALL | Better Auth |
| `cities` | keep |  | 1 | 2 | 0 | 1 | 0 | 0 | yes | service_role:ALL | kept; ops columns trimmed in S2.3 |
| `device_push_tokens` | keep |  | 0 | 4 | 0 | 0 | 0 | 0 | yes | service_role:ALL | unchanged |
| `feature_flags` | keep |  | ? | 1 | 0 | 0 | 2 | 0 | yes | service_role:ALL | S0.2 |
| `in_app_notifications` | keep |  | 109 | 3 | 0 | 0 | 1 | 1 | yes | authenticated:r service_role:ALL | unchanged |
| `listing_media` | keep |  | 114 | 4 | 1 | 0 | 0 | 0 | yes | service_role:ALL | unchanged (phash added in S3.2) |
| `listing_reports` | keep |  | 2 | 4 | 3 | 0 | 0 | 0 | yes | service_role:ALL | kept (R9) |
| `listings` | keep |  | 54 | 16 | 4 | 5 | 4 | 0 | yes | service_role:ALL | kept; new status enum and columns in S2.3 |
| `notification_logs` | keep |  | 113 | 5 | 0 | 0 | 0 | 0 | yes | service_role:ALL | unchanged |
| `profiles` | keep |  | 23 | 4 | 0 | 5 | 1 | 0 | yes | service_role:ALL | kept; role, account_type and status change in S2.3 |
| `property_metadata` | keep |  | 54 | 3 | 1 | 0 | 0 | 0 | yes | service_role:ALL | unchanged |
| `push_subscriptions` | keep |  | 0 | 3 | 0 | 0 | 0 | 0 | yes | service_role:ALL | unchanged |
| `recently_viewed` | keep |  | 0 | 4 | 2 | 0 | 0 | 1 | yes | authenticated:adrw service_role:ALL | unchanged |
| `saved_searches` | keep |  | 1 | 2 | 0 | 0 | 0 | 1 | yes | authenticated:adrw service_role:ALL | unchanged |
| `sub_cities` | keep |  | 6 | 3 | 1 | 1 | 0 | 0 | yes | service_role:ALL | kept; ops columns trimmed in S2.3 |
| `system_configuration` | keep |  | 2 | 2 | 0 | 0 | 0 | 0 | yes | service_role:ALL | kept; brokerage knobs dropped in S2.3 |
| `user_favorites` | keep |  | 2 | 4 | 2 | 0 | 0 | 1 | yes | authenticated:adrw service_role:ALL | unchanged |
| `workflow_guard_mode` | keep |  | 9 | 1 | 0 | 0 | 0 | 0 | yes | service_role:r | mechanism kept |
| `workflow_transition_violations` | keep |  | 0 | 2 | 0 | 0 | 0 | 0 | yes | service_role:r | mechanism kept |
| `workflow_transitions` | keep |  | 146 | 1 | 0 | 0 | 0 | 0 | yes | service_role:r | mechanism kept; v1 rows deleted, v2 graphs seeded in S2.3 |

**Row counts missing for:** `feature_flags` (created after the extraction).

**Sequences owned by archived tables:** none. Sequences owned by kept tables are untouched: `workflow_transition_violations_id_seq`.

**Column-level grants on archived tables:** 0 column(s) carry their own ACL.

## 3. Views

| View | Reads (pg_depend) | Verdict | When | Reason |
|---|---|---|---|---|
| `listing_current_deals` | `listing_promotions` ⚠ | drop | S2.2 | reads listing_promotions; nothing but mobile_listings reads it |
| `listing_current_reservations` | `listing_reservations` ⚠ | drop | S2.2 | reads listing_reservations |
| `mobile_listing_media` | `listing_is_discoverable()`, `listing_media`, `listings` | rewrite | S2.3 | calls listing_is_discoverable(l.is_public, ...); the signature changes in S2.3 |
| `mobile_listings` | `cities`, `listing_current_deals`, `listing_is_discoverable()`, `listings`, `profiles`, `property_metadata`, `sub_cities` | rewrite | S2.2, S2.3, S2.4 | S2.2: deal_price and deal_expires_at become typed NULLs (the view reads listing_current_deals, so it must change before listing_promotions can go; marketplace-app v1 still selects both). S2.3: drop the columns S2.3 removes. S2.4: badges and agency columns |
| `mobile_sub_cities` | `cities`, `sub_cities` | keep |  | reads cities and sub_cities only |

⚠ = a table that is being archived.

## 4. RLS policies

| Table.policy | Command | Verdict | When | Reason |
|---|---|---|---|---|
| `in_app_notifications.in_app_notifications_recipient_select` | SELECT | keep |  | own rows |
| `offer_events.offer_events_participant_select` | SELECT | drop | S2.2 | goes with its table |
| `offers.offers_participant_select` | SELECT | drop | S2.2 | goes with its table |
| `recently_viewed.own recently viewed` | ALL | keep |  | own rows |
| `saved_searches.own saved searches` | ALL | keep |  | own rows |
| `user_favorites.own favorites` | ALL | keep |  | own rows |

## 5. Triggers

A trigger on an archived table disappears with the table, but its function cannot be dropped while the trigger exists, so the DROP plan drops these explicitly (step 4) before the functions (step 5).

| Trigger | Function | Function verdict | Verdict | When | Reason |
|---|---|---|---|---|---|
| `audit_logs.trg_audit_legacy_actions` | `fn_audit_legacy_actions()` | keep | keep |  | rejects legacy audit vocabulary; works on text |
| `auth.users.on_auth_user_created` | `handle_new_user()` | drop | drop | S2.3 | Supabase-era hook on auth.users; calls handle_new_user. Already gone on the self-hosted target (identity.ts header); still present in the Supabase-origin schema this replica was built from |
| `feature_flags.trg_feature_flags_audit` | `_feature_flags_audit()` | keep | keep |  | S0.2 |
| `feature_flags.trg_feature_flags_stamp` | `_feature_flags_stamp()` | keep | keep |  | S0.2 |
| `in_app_notifications.trg_notify_in_app_notification` | `fn_notify_in_app_notification()` | keep | keep |  | realtime notify for the notifications topic |
| `listings.trg_listing_deal_below_price` | `fn_listing_deal_below_price()` | drop | drop | S2.2 | reads listing_promotions |
| `listings.trg_listing_transition_guard` | `fn_guard_status_transition()` | keep | keep |  | guard mechanism; v2 listing graph seeded in S2.3 |
| `listings.trg_listing_unavailable_cascade` | `fn_listing_unavailable_cascade()` | drop | drop | S2.2 | cascades a listing closing into offers, requirements and showings (all archived); v2 does it in module code (S3.1, S5.2) |
| `listings.trg_set_listing_high_value` | `set_listing_high_value()` | drop | drop | S2.3 | writes listings.is_high_value, which S2.3 drops |
| `profiles.trg_profile_staff_assignment` | `fn_profile_to_staff_assignment()` | drop | drop | S2.2 | writes staff_assignments; without this a profiles UPDATE fails once the table is gone |
| `activities.trg_backfill_only_activities` | `fn_guard_backfill_only()` | drop | drop | S2.2 | goes with its table |
| `activities.trg_requirement_touch_activity` | `fn_requirement_touch()` | drop | drop | S2.2 | goes with its table |
| `advisor_profiles.trg_advisor_staff_assignment` | `fn_per_role_to_staff_assignment()` | drop | drop | S2.2 | goes with its table |
| `agreement_codes.trg_agreement_code_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `agreements.trg_agreement_rules` | `fn_agreement_rules()` | drop | drop | S2.2 | goes with its table |
| `agreements.trg_agreement_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `city_admin_profiles.trg_city_admin_staff_assignment` | `fn_per_role_to_staff_assignment()` | drop | drop | S2.2 | goes with its table |
| `city_finance_profiles.trg_city_finance_staff_assignment` | `fn_per_role_to_staff_assignment()` | drop | drop | S2.2 | goes with its table |
| `customers.trg_customer_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `inquiries.trg_backfill_only_inquiries` | `fn_guard_backfill_only()` | drop | drop | S2.2 | goes with its table |
| `inquiries.trg_customer_merged_readonly_inquiry` | `fn_customer_merged_readonly()` | drop | drop | S2.2 | goes with its table |
| `inquiries.trg_requirement_touch_inquiry` | `fn_requirement_touch()` | drop | drop | S2.2 | goes with its table |
| `invoices.trg_lock_invoice_identity` | `fn_lock_invoice_identity()` | drop | drop | S2.2 | goes with its table |
| `listing_transactions.trg_deal_agreed_variance` | `_trg_deal_agreed_variance()` | drop | drop | S2.2 | goes with its table |
| `listing_transactions.trg_deal_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `listing_transactions.trg_lock_txn_financials` | `fn_lock_transaction_financials()` | drop | drop | S2.2 | goes with its table |
| `listing_transactions.trg_notify_listing_transaction_change` | `fn_notify_listing_transaction_change()` | drop | drop | S2.2 | goes with its table |
| `listing_transactions.trg_txn_geo` | `fn_set_geo_from_listing()` | drop | drop | S2.2 | goes with its table |
| `local_broker_profiles.trg_local_broker_staff_assignment` | `fn_per_role_to_staff_assignment()` | drop | drop | S2.2 | goes with its table |
| `offer_events.trg_requirement_touch_offer_event` | `fn_requirement_touch()` | drop | drop | S2.2 | goes with its table |
| `offers.trg_customer_blocked_offer` | `fn_customer_blocked()` | drop | drop | S2.2 | goes with its table |
| `offers.trg_customer_merged_readonly_offer` | `fn_customer_merged_readonly()` | drop | drop | S2.2 | goes with its table |
| `offers.trg_offer_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `payout_requests.trg_payout_dispute_hold` | `_trg_payout_dispute_hold()` | drop | drop | S2.2 | goes with its table |
| `payout_requests.trg_payout_geo` | `fn_set_geo_from_transaction()` | drop | drop | S2.2 | goes with its table |
| `payout_requests.trg_payout_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `property_requirements.trg_customer_blocked_requirement` | `fn_customer_blocked()` | drop | drop | S2.2 | goes with its table |
| `property_requirements.trg_customer_merged_readonly_requirement` | `fn_customer_merged_readonly()` | drop | drop | S2.2 | goes with its table |
| `property_requirements.trg_notify_requirement_change` | `fn_notify_requirement_change()` | drop | drop | S2.2 | goes with its table |
| `property_requirements.trg_requirement_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `requirement_advisor_events.trg_backfill_only_requirement_advisor_events` | `fn_guard_backfill_only()` | drop | drop | S2.2 | goes with its table |
| `showing_requests.trg_requirement_touch_showing` | `fn_requirement_touch()` | drop | drop | S2.2 | goes with its table |
| `showing_requests.trg_showing_executor_audit` | `fn_showing_executor_audit()` | drop | drop | S2.2 | goes with its table |
| `showing_requests.trg_showing_executor_rules` | `fn_showing_executor_rules()` | drop | drop | S2.2 | goes with its table |
| `showing_requests.trg_showing_transition_guard` | `fn_guard_status_transition()` | keep | drop | S2.2 | goes with its table |
| `showing_requests.trg_showings_geo` | `fn_set_geo_from_listing()` | drop | drop | S2.2 | goes with its table |
| `staff_assignments.trg_staff_assignment_to_profile` | `fn_staff_assignment_to_profile()` | drop | drop | S2.2 | goes with its table |
| `subcity_admin_profiles.trg_subcity_admin_staff_assignment` | `fn_per_role_to_staff_assignment()` | drop | drop | S2.2 | goes with its table |

## 6. Foreign keys from kept tables into archived tables

These block `DROP TABLE` (there is no `CASCADE` in the plan), so each constraint is dropped first. The *column* it sits on is dropped in S2.3.

| Constraint | References | Verdict | When | Reason |
|---|---|---|---|---|
| `listings.fk_listings_local_broker` | `local_broker_profiles` | drop | S2.2 | points at local_broker_profiles; the column goes in S2.3 |
| `listings.fk_listings_sourcing_admin` | `subcity_admin_profiles` | drop | S2.2 | points at subcity_admin_profiles; the column goes in S2.3 |

## 7. Functions

Found by: **dep** = `pg_depend`, **txt** = the table name appears in `pg_get_functiondef()`. *Calls dropped* = the callee is marked `drop`; *Dropped columns* = it reads a column S2.3 removes; *v1 status* = it names a ListingStatus value the v2 enum drops. A `rewrite` function that still names an archived table is **dangling** from the moment S2.2 runs until its `when` migration (§10).

| Function | SD | Archived tables (how) | Calls dropped | Dropped columns / v1 status | Verdict | When | Reason |
|---|:-:|---|---|---|---|---|---|
| `_feature_flags_audit()` | SD |  |  |  | keep |  | S0.2 |
| `_feature_flags_stamp()` |  |  |  |  | keep |  | S0.2 |
| `_normalize_phone()` | SD |  |  |  | keep |  | phone normalisation, pinned to the msisdn.json parity fixture |
| `_profile_verified_contacts()` | SD |  |  |  | keep |  | verified phone and email from Better Auth; S3.4 phone verification can reuse it |
| `_transition_listing()` | SD |  |  |  | keep |  | listing status door |
| `_transition_listings()` | SD |  |  |  | keep |  | listing status door, bulk |
| `current_profile_role()` | SD |  |  |  | keep |  | S0.2 role lookup that works under withUser; the ::text cast survives the UserRole swap |
| `delete_notification()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `fn_audit_legacy_actions()` | SD |  |  |  | keep |  | rejects legacy audit vocabulary; casts to text, so it survives AuditAction becoming text |
| `fn_guard_status_transition()` | SD |  |  |  | keep |  | the guard-trigger mechanism (reads workflow_transitions); S2.3 reseeds the graphs |
| `fn_notify_in_app_notification()` |  |  |  |  | keep |  | pg_notify for notifications:<id>, the one realtime topic apps/api still authorizes |
| `get_my_avatar_url()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `get_my_notifications()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `get_notification_prefs()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `list_cities()` | SD |  |  |  | keep |  | the S0.3 contract pilot reads it |
| `list_feature_flags()` | SD |  |  |  | keep |  | S0.2 |
| `list_sub_cities()` | SD |  |  |  | keep |  | the S0.3 contract pilot reads it |
| `mark_all_notifications_read()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `mark_notification_read()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `owner_add_listing_media()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_delete_listing_media()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_delete_listing_video()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_get_listing_video()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_list_listing_media()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_notify_self()` | SD |  |  |  | keep |  | writes the caller's own in_app_notifications row |
| `owner_request_video_upload()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_set_media_order()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `owner_set_primary_media()` | SD |  |  |  | keep |  | media alias kept by S3.1 |
| `register_push_token()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `report_listing()` | SD |  |  |  | keep |  | R9: reports stay |
| `update_my_avatar()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `update_notification_prefs()` | SD |  |  |  | keep |  | spec removal-inventory section 5: keep |
| `_cfg()` | SD |  |  | system_configuration.ghost_exit_calls, system_configuration.ghost_exit_days, system_configuration.lease_renewal_lead_days, system_configuration.offer_ghost_hours, system_configuration.offer_reminder_hours, system_configuration.requirement_budget_band_pct, system_configuration.reserve_ttl_hours, system_configuration.variance_tolerance_pct | rewrite | S2.3 | the operating-constants seam, but its whitelist is nine v1 keys and eight are columns S2.3 drops (only offer_counter_cap survives); the v2 keys arrive with their stages |
| `_profile_active()` | SD |  |  | profiles.assignment_status | rewrite | S2.3 | reads profiles.assignment_status; moves to profiles.status |
| `_require_staff()` | SD |  |  | profiles.assignment_status | rewrite | S2.3 | compares v1 role strings and assignment_status; v2 roles and status |
| `become_owner()` | SD |  |  | profiles.identity_verification_status, profiles.is_owner | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub (it also writes profiles.is_owner, which S2.3 drops) |
| `cancel_my_requirement()` | SD | property_requirements (txt) | _actor_customer, _transition_requirement |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `cancel_showing()` | SD | showing_requests (txt) | _actor_customer, _cancel_showing |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `confirm_offer_draft()` | SD | offer_events (txt), offers (txt), requirement_listings (txt) | _actor_customer, _notify_offer_advisor, _transition_offer | listings.is_public, listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `confirm_showing()` | SD | showing_requests (txt) | _actor_customer |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `create_find_me_request()` | SD | inquiries (txt) | _create_requirement, _find_or_create_customer |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `create_inquiry()` | SD | inquiries (txt), requirement_listings (txt) | _actor_customer, _find_or_create_customer, _find_or_create_requirement | listings.is_high_value, listings.is_public, system_configuration.contact_attempt_ttl_hours | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_boost_options()` | SD | boost_bank_accounts (txt), boost_packages (txt) |  |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_broker_status()` | SD | broker_applications (txt) |  |  | rewrite | S2.2 | marketplace-app's auth bootstrap still calls it; broker_applications is archived, so application_status returns NULL |
| `get_my_appointments()` | SD | property_requirements (txt), showing_requests (txt) | _actor_customer |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_my_boost_requests()` | SD | boost_packages (txt), listing_boost_records (txt) |  |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_my_listings()` | SD |  |  | listings.is_boosted, listings.is_demoted, listings.is_public | rewrite | S2.3 | selects columns S2.3 drops (kept alias until S3.1) |
| `get_my_offers()` | SD | customers (txt), offers (txt), property_requirements (txt) |  |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_my_requirements()` | SD | offers (txt), property_requirements (txt), requirement_areas (txt), requirement_listings (txt), showing_requests (txt) | _actor_customer |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_offer_contact()` | SD | customers (txt), offers (txt), property_requirements (txt) | _offer_party | listings.is_high_value, listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_offer_thread()` | SD | customers (txt), offer_events (txt), offers (txt), property_requirements (txt) | _offer_party | listings.is_high_value, listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `get_public_offer_counts()` | SD | offers (txt) |  |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `listing_accepts_offers()` |  |  |  |  | rewrite | S2.3, S2.4 | S2.3: lose p_is_public; S2.4: status = active |
| `listing_is_discoverable()` |  |  |  |  | rewrite | S2.3, S2.4 | S2.3: lose the p_is_public parameter before the column drops; S2.4: status in (active, under_offer) and deleted_at is null |
| `notify_saved_search_matches()` | SD |  |  | listings.is_public | rewrite | S2.3 | selects on listings.is_public; uses listing_is_discoverable |
| `owner_clear_deal()` | SD |  | _set_listing_deal |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `owner_create_listing()` | SD |  | _set_listing_deal | listings.is_public, listings.listing_source, listings.listing_tier, profiles.is_owner | rewrite | S2.2, S2.3 | calls _set_listing_deal (dropped in S2.2) and writes columns S2.3 drops |
| `owner_delete_listing()` | SD | offers (txt) | _assert_listing_withdrawable | listings.is_public / status closed | rewrite | S2.2 | checks open offers in the archived offers table; v2 has none until S5.2 |
| `owner_get_listing()` | SD |  |  |  | rewrite | S2.3 | returns v1 listing columns (kept alias until S3.1) |
| `owner_list_offers()` | SD | customers (txt), offers (txt), property_requirements (txt) |  | listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `owner_renew_listing()` | SD |  |  | listings.is_demoted | rewrite | S2.3 | reads columns S2.3 drops |
| `owner_submit_listing()` | SD |  |  |  / status pending_verification | rewrite | S2.3 | v1 status door (pending_verification); v2 submit is S3.1 |
| `owner_update_listing()` | SD |  | _set_listing_deal |  / status pending_verification | rewrite | S2.2, S2.3 | calls _set_listing_deal (dropped in S2.2) and writes columns S2.3 drops |
| `report_fall_through()` | SD | customers (txt), offer_events (txt), offers (txt) | _notify_offer_advisor, _offer_actor_role, _offer_party, _release_reservation, _transition_offer | listings.is_high_value, listings.is_single_unit, listings.local_broker_id / status reserved | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `request_boost()` | SD | boost_bank_accounts (txt), boost_packages (txt), listing_boost_records (txt) |  |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `respond_offer()` | SD | offers (txt) | _apply_offer_response, _offer_actor_role, _offer_party |  | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `submit_offer()` | SD | inquiries (txt), offer_events (txt), offers (txt), property_requirements (txt) | _check_offer_terms, _find_or_create_customer, _find_or_create_requirement, _notify_offer_advisor, _offer_requirement_ready | listings.is_public, listings.is_single_unit, listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `withdraw_offer()` | SD | offer_events (txt), offers (txt) | _notify_offer_advisor, _offer_party, _transition_offer | listings.local_broker_id | rewrite | S2.2 | compat window: 410 gone_upgrade_required stub |
| `_active_advisor()` | SD | advisor_profiles (txt) | _staff_active | profiles.assignment_status | drop | S2.2 | advisor routing |
| `_actor_customer()` | SD |  | _link_customer_profile |  | drop | S2.2 | customer identity |
| `_agreement_capturers()` | SD | offers (txt), property_requirements (txt), showing_requests (txt) | _designated_closer | profiles.assignment_status | drop | S2.2 | agreement capture and codes; tables archived |
| `_apply_offer_response()` | SD | customers (txt), offer_events (txt), offers (txt) | _notify_offer_advisor, _transition_offer | listings.is_single_unit, listings.local_broker_id | drop | S2.2 | v1 offer workflow |
| `_assert_listing_withdrawable()` | SD | listing_transactions (txt) |  |  / status reserved | drop | S2.2 | reads listing_transactions |
| `_assign_requirement_advisor()` | SD | follow_ups (txt), property_requirements (txt), requirement_advisor_events (txt) | _active_advisor |  | drop | S2.2 | requirement workflow; tables archived |
| `_assign_showing_executor()` | SD | calendar_slots (txt), showing_requests (txt) | _executor_candidates |  | drop | S2.2 | requirement advisor or showing executor assignment |
| `_assign_waiting_requirements()` | SD | property_requirements (txt) | _assign_requirement_advisor, _transition_requirement, resolve_requirement_advisor |  | drop | S2.2 | requirement workflow; tables archived |
| `_assignment_chain()` | SD | city_admin_profiles (txt), local_broker_profiles (txt), subcity_admin_profiles (txt) | _staff_active | listings.local_broker_id | drop | S2.2 | city/subcity assignment chain |
| `_bind_agreement_code()` | SD | agreement_codes (txt), agreement_events (txt), agreements (txt), offers (txt) |  |  | drop | S2.2 | agreement capture and codes; tables archived |
| `_broker_tier()` | SD | local_broker_profiles (txt) |  |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `_cancel_showing()` | SD | customers (txt), property_requirements (txt), showing_requests (txt) | _transition_showing | listings.last_verified_at | drop | S2.2 | showing workflow |
| `_check_offer_terms()` |  |  |  |  | drop | S2.2 | v1 offer workflow (S5.2 writes its own) |
| `_create_requirement()` | SD | customers (txt), property_requirements (txt) | _normalize_requirement_criteria |  | drop | S2.2 | requirement workflow; tables archived |
| `_customer_survivor()` | SD | customers (txt) |  |  | drop | S2.2 | customer merge |
| `_deal_agreed_variance()` | SD | agreements (txt) |  |  | drop | S2.2 | deal verification and owner price drops; tables archived |
| `_designated_closer()` | SD |  | _assignment_chain |  | drop | S2.2 | designated closer; v1 deal rule |
| `_executor_candidates()` | SD | advisor_profiles (txt), city_admin_profiles (txt), local_broker_profiles (txt), property_requirements (txt), subcity_admin_profiles (txt) | _active_advisor, _assignment_chain, _staff_active | listings.local_broker_id | drop | S2.2 | showing executor routing |
| `_expire_stale_requirements()` | SD | offers (txt), property_requirements (txt), showing_requests (txt), subcity_admin_profiles (txt) | _staff_active, _transition_requirement |  | drop | S2.2 | requirement workflow; tables archived |
| `_extend_reservation()` | SD | listing_reservations (txt) |  |  | drop | S2.2 | reserve window; table archived |
| `_find_or_create_customer()` | SD | customer_contacts (txt), customers (txt) | _customer_survivor, _link_customer_profile |  | drop | S2.2 | customer identity |
| `_find_or_create_requirement()` | SD | customers (txt), property_requirements (txt), requirement_listings (txt) |  | system_configuration.requirement_budget_band_pct | drop | S2.2 | requirement workflow; tables archived |
| `_guest_hash()` |  |  |  |  | drop | S2.2 | guest offers |
| `_guest_offer_authority()` | SD | city_admin_profiles (txt), intake_city_assignments (txt), property_requirements (txt) | _staff_active |  | drop | S2.2 | guest offers |
| `_is_my_customer()` | SD | customers (txt) |  |  | drop | S2.2 | customer identity |
| `_issue_offer_guest_token()` | SD | customer_contacts (txt), customers (txt), offer_guest_tokens (txt), offers (txt) | _guest_hash, _guest_offer_authority |  | drop | S2.2 | guest offers |
| `_link_customer_profile()` | SD | customer_contacts (txt), customers (txt), inquiries (txt) | _customer_survivor, _find_or_create_customer |  | drop | S2.2 | customer identity |
| `_listing_unavailable_cascade()` | SD | customers (txt), listing_transactions (txt), offers (txt), property_requirements (txt), requirement_listings (txt), showing_requests (txt) | _release_reservation, _transition_offer, _transition_showing |  / status unavailable | drop | S2.2 | cascade into offers, requirements and showings |
| `_mark_agreement_signed()` | SD | agreement_events (txt), agreements (txt), offers (txt), reservation_conflicts (txt) | _open_reservation, _require_agreement_capturer, _transition_agreement | listings.is_single_unit / status reserved | drop | S2.2 | agreement capture and codes; tables archived |
| `_normalize_requirement_criteria()` | SD |  |  |  | drop | S2.2 | requirement workflow; tables archived |
| `_notify_offer_advisor()` | SD | offers (txt), property_requirements (txt) |  |  | drop | S2.2 | v1 offer workflow |
| `_offer_actor_role()` |  |  |  |  | drop | S2.2 | v1 offer workflow |
| `_offer_party()` | SD | customers (txt), offers (txt) |  | listings.local_broker_id | drop | S2.2 | v1 offer workflow |
| `_offer_requirement_ready()` | SD | property_requirements (txt) | _assign_requirement_advisor, _transition_requirement, resolve_requirement_advisor |  | drop | S2.2 | requirement workflow; tables archived |
| `_open_reservation()` | SD | listing_reservations (txt) |  | system_configuration.reserve_ttl_hours | drop | S2.2 | reserve window; table archived |
| `_register_agreement_photo()` | SD | agreement_events (txt), agreements (txt), legal_documents (txt) | _bind_agreement_code, _require_agreement_capturer, _transition_agreement |  | drop | S2.2 | agreement capture and codes; tables archived |
| `_reject_open_payouts()` | SD | payout_requests (txt) |  |  | drop | S2.2 | payouts; table archived |
| `_release_reservation()` | SD | listing_reservations (txt) |  |  | drop | S2.2 | reserve window; table archived |
| `_require_agreement_capturer()` | SD | agreements (txt), offers (txt) | _agreement_capturers, _designated_closer |  | drop | S2.2 | agreement capture and codes; tables archived |
| `_require_broker()` | SD | local_broker_profiles (txt) |  |  | drop | S2.2 | partner-app broker guard (_require_broker) |
| `_require_showing_executor()` | SD | showing_requests (txt) |  | profiles.assignment_status | drop | S2.2 | showing executor guard |
| `_requirement_advisor_candidates()` | SD | advisor_profiles (txt), property_requirements (txt) | _staff_active | profiles.assignment_status | drop | S2.2 | advisor routing |
| `_requirement_terminal_cascade()` | SD | agreements (txt), customers (txt), follow_ups (txt), listing_transactions (txt), offers (txt), property_requirements (txt), showing_requests (txt) | _release_reservation, _transition_offer, _transition_showing | listings.is_single_unit, listings.local_broker_id / status reserved | drop | S2.2 | requirement workflow; tables archived |
| `_reschedule_showing()` | SD | calendar_slots (txt), customers (txt), property_requirements (txt), showing_requests (txt) |  |  | drop | S2.2 | showing workflow |
| `_set_listing_deal()` | SD | listing_promotions (txt) |  |  | drop | S2.2 | deal verification and owner price drops; tables archived |
| `_slot_bounds()` |  |  |  |  | drop | S2.2 | calendar slot arithmetic |
| `_slot_index()` |  |  |  |  | drop | S2.2 | calendar slot arithmetic |
| `_staff_active()` | SD | staff_assignments (txt) |  |  | drop | S2.2 | reads staff_assignments |
| `_store_customer_phone_otp()` | SD | customer_contacts (txt), customer_phone_otps (txt), customers (txt), property_requirements (txt) | _guest_hash, _guest_offer_authority |  | drop | S2.2 | customer phone OTP |
| `_transition_agreement()` | SD | agreements (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_agreement_code()` | SD | agreement_codes (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_customer()` | SD | customers (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_deal()` | SD | listing_transactions (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_offer()` | SD | offers (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_payout()` | SD | payout_requests (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_requirement()` | SD | customers (txt), listing_transactions (txt), offers (txt), property_requirements (txt) | _requirement_terminal_cascade |  | drop | S2.2 | v1 status door for an archived entity |
| `_transition_showing()` | SD | calendar_slots (txt), showing_requests (txt) |  |  | drop | S2.2 | v1 status door for an archived entity |
| `_trg_deal_agreed_variance()` | SD |  | _deal_agreed_variance |  | drop | S2.2 | deal verification and owner price drops; tables archived |
| `_trg_payout_dispute_hold()` | SD | disputes (txt) |  |  | drop | S2.2 | payouts; table archived |
| `_update_requirement_criteria()` | SD | property_requirements (txt) | _normalize_requirement_criteria |  | drop | S2.2 | requirement workflow; tables archived |
| `_warn_expiring_requirements()` | SD | customers (txt), offers (txt), property_requirements (txt), showing_requests (txt) |  |  | drop | S2.2 | requirement workflow; tables archived |
| `abandon_deal()` | SD | agreement_codes (txt), agreements (txt), city_admin_profiles (txt), customers (txt), lease_contracts (txt), listing_transactions (txt), offer_events (txt), offers (txt) | _designated_closer, _notify_offer_advisor, _reject_open_payouts, _release_reservation, _staff_active, _transition_deal, _transition_offer | listings.is_public, listings.is_single_unit / status closed | drop | S2.2 | deal verification and owner price drops; tables archived |
| `apply_for_broker()` | SD | broker_applications (txt) |  |  | drop | S2.2 | partner-app onboarding |
| `approve_boost()` | SD | listing_boost_records (txt) |  | listings.boosted_at, listings.is_boosted | drop | S2.2 | v1 boost approval; replaced by payment.confirm (S4.2) |
| `block_broker_slot()` | SD | calendar_slots (txt) | _require_broker, _slot_bounds |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `broker_delete_listing_video()` | SD |  | _require_broker | listings.local_broker_id | drop | S2.2 | partner-app broker RPC; unmapped since S1.5 |
| `broker_request_video_upload()` | SD |  | _require_broker | listings.local_broker_id | drop | S2.2 | partner-app broker RPC; unmapped since S1.5 |
| `cancel_guest_offer_draft()` | SD | customers (txt), offer_guest_tokens (txt), offers (txt), on_behalf_actions (txt) | _guest_offer_authority, _transition_offer |  | drop | S2.2 | guest offers |
| `capture_signed_agreement()` | SD | agreement_events (txt), agreements (txt) | _mark_agreement_signed, _register_agreement_photo, _require_agreement_capturer, save_agreement_draft |  | drop | S2.2 | agreement capture and codes; tables archived |
| `clear_broker_deal()` | SD |  | _require_broker, _set_listing_deal | listings.local_broker_id | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `close_broker_deal_v2()` | SD | agreement_codes (txt), agreement_events (txt), agreements (txt), city_finance_profiles (txt), commission_rules (txt), company_payment_accounts (txt), customers (txt), lease_contracts (txt), legal_documents (txt), listing_transactions (txt), local_broker_profiles (txt), offers (txt), showing_requests (txt) | _designated_closer, _staff_active, _transition_agreement_code | listings.is_public, listings.listing_source, system_configuration.fomo_duration_days, system_configuration.lease_renewal_lead_days / status reserved | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `complete_broker_showing()` | SD | follow_ups (txt), property_requirements (txt), requirement_listings (txt), showing_requests (txt) | _cancel_showing, _require_showing_executor, _transition_showing | listings.last_verified_at | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `confirm_closing_amount()` | SD | customers (txt), listing_transactions (txt), offers (txt) |  |  | drop | S2.2 | deal closing; tables archived |
| `confirm_guest_offer()` | SD | customer_contacts (txt), customers (txt), offer_events (txt), offer_guest_tokens (txt), offers (txt), on_behalf_actions (txt), requirement_listings (txt) | _guest_hash, _notify_offer_advisor, _transition_offer | listings.is_public, listings.local_broker_id | drop | S2.2 | guest offers |
| `delete_broker_listing()` | SD | listing_transactions (txt) | _assert_listing_withdrawable, _require_broker | listings.is_public, listings.local_broker_id / status closed | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `draft_offer()` | SD | customers (txt), offers (txt), property_requirements (txt) | _check_offer_terms | listings.is_public, listings.is_single_unit | drop | S2.2 | v1 offer workflow |
| `draft_offer_for_guest()` | SD | customer_contacts (txt), customer_phone_otps (txt), customers (txt), offers (txt), on_behalf_actions (txt), property_requirements (txt) | _check_offer_terms, _guest_offer_authority | listings.is_public, listings.is_single_unit | drop | S2.2 | guest offers |
| `fn_agreement_rules()` | SD | offers (txt) |  |  | drop | S2.2 | agreement capture and codes; tables archived |
| `fn_customer_blocked()` | SD | customers (txt) |  |  | drop | S2.2 | trigger function on requirements and offers |
| `fn_customer_merged_readonly()` | SD | customers (txt) |  |  | drop | S2.2 | trigger function on requirements, offers and inquiries |
| `fn_guard_backfill_only()` | SD | activities (txt) |  |  | drop | S2.2 | trigger function guarding the v1 backfill tables |
| `fn_listing_deal_below_price()` | SD | listing_promotions (txt) |  |  | drop | S2.2 | deal verification and owner price drops; tables archived |
| `fn_listing_unavailable_cascade()` |  |  | _listing_unavailable_cascade |  / status closed, rented_outside_platform, sold_outside_platform, temporarily_closed, unavailable | drop | S2.2 | trigger function calling _listing_unavailable_cascade |
| `fn_lock_invoice_identity()` |  |  |  |  | drop | S2.2 | trigger function of v1 invoices |
| `fn_lock_transaction_financials()` |  |  |  |  | drop | S2.2 | trigger function of listing_transactions |
| `fn_notify_listing_transaction_change()` |  |  |  |  | drop | S2.2 | realtime notify for listing_transactions |
| `fn_notify_requirement_change()` |  |  |  |  | drop | S2.2 | requirement workflow; tables archived |
| `fn_per_role_to_staff_assignment()` | SD | staff_assignments (txt) |  | profiles.assignment_status | drop | S2.2 | trigger function copying per-role profiles into staff_assignments |
| `fn_profile_to_staff_assignment()` | SD | staff_assignments (txt) |  | profiles.assignment_status | drop | S2.2 | trigger function copying profiles into staff_assignments |
| `fn_requirement_touch()` | SD | offer_events (txt), offers (txt), property_requirements (txt) |  |  | drop | S2.2 | requirement workflow; tables archived |
| `fn_set_geo_from_listing()` |  |  |  |  | drop | S2.2 | trigger function of listing_transactions and showing_requests |
| `fn_set_geo_from_transaction()` |  | listing_transactions (txt) |  |  | drop | S2.2 | trigger function of payout_requests |
| `fn_showing_executor_audit()` | SD |  |  |  | drop | S2.2 | trigger function of showing_requests |
| `fn_showing_executor_rules()` | SD |  |  |  | drop | S2.2 | trigger function of showing_requests |
| `fn_staff_assignment_to_profile()` | SD |  |  | profiles.assignment_status | drop | S2.2 | trigger function projecting staff_assignments onto profiles.assignment_status |
| `get_broker_context()` | SD | broker_applications (txt), local_broker_profiles (txt) |  | profiles.identity_verification_status | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_broker_dashboard()` | SD | listing_transactions (txt), payout_requests (txt) | _require_broker | listings.local_broker_id / status pending_verification | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_broker_deal()` | SD | invoices (txt), listing_transactions (txt), payout_requests (txt) | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_broker_listing()` | SD | offers (txt) | _require_broker | listings.is_high_value, listings.local_broker_id / status closed | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_broker_notifications()` | SD |  | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_broker_showing()` | SD | customer_contacts (txt), customers (txt), offers (txt), property_requirements (txt), showing_requests (txt) | _require_showing_executor |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_deal_commission_preview_v2()` | SD | commission_rules (txt), offers (txt) | _require_broker | listings.listing_source, listings.local_broker_id | drop | S2.2 | deal verification and owner price drops; tables archived |
| `get_guest_offer_for_token()` | SD | offer_guest_tokens (txt), offers (txt) | _guest_hash |  | drop | S2.2 | guest offers |
| `get_legacy_record()` | SD | legacy_crm_archive (txt), legacy_record_map (txt) |  |  | drop | S2.2 | reads legacy_record_map and legacy_crm_archive (read-only provenance, moves to archive_v1) |
| `get_my_last_broker_application()` | SD | broker_applications (txt) |  |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `get_offer_agreement()` | SD | agreement_codes (txt), agreements (txt), offers (txt) | _agreement_capturers, _designated_closer |  / status closed | drop | S2.2 | agreement capture and codes; tables archived |
| `handle_new_user()` | SD |  |  | profiles.identity_verification_status | drop | S2.3 | Supabase-era trigger function; writes profiles.identity_verification_status and role 'tenant'. Verified: packages/auth/src/identity.ts creates profiles in TypeScript and its header says the self-hosted target already dropped the trigger and left this function orphaned. Production (still Supabase-origin) has both |
| `list_broker_deals()` | SD | invoices (txt), listing_transactions (txt), payout_requests (txt) | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `list_broker_listings()` | SD | offers (txt) | _require_broker | listings.is_high_value, listings.local_broker_id / status closed | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `list_broker_slots()` | SD | calendar_slots (txt), customer_contacts (txt), customers (txt), showing_requests (txt) | _require_broker, _slot_index |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `list_deal_payment_accounts_v2()` | SD | company_payment_accounts (txt), offers (txt) | _require_broker | listings.local_broker_id | drop | S2.2 | deal verification and owner price drops; tables archived |
| `mark_agreement_owner_signed()` | SD |  | _mark_agreement_signed |  | drop | S2.2 | agreement capture and codes; tables archived |
| `mark_agreement_tenant_signed()` | SD |  | _mark_agreement_signed |  | drop | S2.2 | agreement capture and codes; tables archived |
| `mark_all_broker_notifications_read()` | SD |  | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `mark_broker_notification_read()` | SD |  | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `notify_overdue_showings()` | SD | calendar_slots (txt), city_admin_profiles (txt), intake_city_assignments (txt), showing_requests (txt) |  | profiles.assignment_status | drop | S2.2 | showing workflow cron |
| `owner_get_single_unit()` | SD |  |  | listings.is_single_unit | drop | S2.3 | reads listings.is_single_unit; not mapped in apps/api |
| `owner_set_single_unit()` | SD |  |  | listings.is_single_unit | drop | S2.3 | writes listings.is_single_unit; not mapped in apps/api |
| `raise_dispute()` | SD | city_admin_profiles (txt), city_finance_profiles (txt), disputes (txt), listing_transactions (txt), payout_requests (txt), transaction_ledger_entries (txt) | _staff_active |  | drop | S2.2 | disputes; table archived |
| `register_agreement_photo()` | SD |  | _register_agreement_photo |  | drop | S2.2 | agreement capture and codes; tables archived |
| `reject_boost()` | SD | listing_boost_records (txt) |  |  | drop | S2.2 | v1 boost approval; replaced by payment.reject (S4.2) |
| `renew_broker_listing()` | SD |  | _require_broker | listings.is_demoted, listings.local_broker_id | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `request_broker_boost()` | SD | boost_bank_accounts (txt), boost_packages (txt), listing_boost_records (txt) | _require_broker | listings.local_broker_id | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `reschedule_broker_showing()` | SD |  | _require_showing_executor, _reschedule_showing, _slot_bounds |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `resolve_requirement_advisor()` | SD |  | _requirement_advisor_candidates |  | drop | S2.2 | advisor routing |
| `respond_offer_on_behalf()` | SD | intake_city_assignments (txt), offer_events (txt), offers (txt), on_behalf_actions (txt), property_requirements (txt), subcity_admin_profiles (txt) | _apply_offer_response, _offer_actor_role | profiles.assignment_status | drop | S2.2 | staff acting for a guest |
| `resubmit_broker_deal()` | SD | city_finance_profiles (txt), commission_rules (txt), company_payment_accounts (txt), customers (txt), lease_contracts (txt), legal_documents (txt), listing_transactions (txt), offers (txt) | _designated_closer, _staff_active, _transition_deal | system_configuration.lease_renewal_lead_days | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `save_agreement_draft()` | SD | agreement_events (txt), agreements (txt), offers (txt) | _agreement_capturers, _require_agreement_capturer, _transition_agreement |  | drop | S2.2 | agreement capture and codes; tables archived |
| `set_broker_listing_status()` | SD |  | _broker_tier, _require_broker | listings.is_public, listings.local_broker_id / status closed, pending_verification, rented_outside_platform, sold_outside_platform, temporarily_closed | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `set_listing_high_value()` |  |  |  | cities.anti_leakage_threshold_etb, listings.is_high_value, system_configuration.anti_leakage_threshold_etb | drop | S2.3 | writes listings.is_high_value from the anti-leakage threshold; both go in S2.3 |
| `start_broker_showing()` | SD | customers (txt), showing_requests (txt) | _require_showing_executor, _transition_showing |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `submit_broker_application()` | SD | broker_applications (txt) |  |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `submit_offer_on_behalf()` | SD | customers (txt), offer_events (txt), offers (txt), on_behalf_actions (txt), property_requirements (txt), requirement_listings (txt) | _check_offer_terms, _notify_offer_advisor | listings.is_single_unit, listings.local_broker_id | drop | S2.2 | staff acting for a guest |
| `unblock_broker_slot()` | SD | calendar_slots (txt) | _require_broker |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `update_partner_profile()` | SD |  |  |  | drop | S2.2 | partner-app profile edit; unmapped since S1.5 |
| `upsert_broker_listing()` | SD | listing_promotions (txt) | _broker_tier, _require_broker, _set_listing_deal | listings.is_public, listings.listing_source, listings.local_broker_id / status closed, pending_verification, reserved | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `verify_broker_showing_code()` | SD | showing_requests (txt) | _require_showing_executor |  | drop | S2.2 | partner-app broker RPC or broker helper; unmapped since S1.5 |
| `verify_customer_phone_otp()` | SD | customer_contacts (txt), customer_phone_otps (txt), on_behalf_actions (txt), property_requirements (txt) | _guest_hash, _guest_offer_authority |  | drop | S2.2 | customer phone OTP |

## 8. Columns dropped in S2.3, and the kept SQL that still reads them

Scope: the column lists in `spec/data-model.md` §1 that exist on the replica. Used to size S2.3: a reader that is not dropped must be rewritten **before** its column goes.

| Column | Read by (not dropped in S2.2) |
|---|---|
| `cities.anti_leakage_threshold_etb` | `set_listing_high_value()` (drop) |
| `listings.boosted_at` | — |
| `listings.is_boosted` | `get_my_listings()` (rewrite), `mobile_listings` view (rewrite) |
| `listings.is_demoted` | `get_my_listings()` (rewrite), `mobile_listings` view (rewrite), `owner_renew_listing()` (rewrite) |
| `listings.is_high_value` | `create_inquiry()` (rewrite), `get_offer_contact()` (rewrite), `get_offer_thread()` (rewrite), `report_fall_through()` (rewrite), `set_listing_high_value()` (drop) |
| `listings.is_public` | `confirm_offer_draft()` (rewrite), `create_inquiry()` (rewrite), `get_my_listings()` (rewrite), `mobile_listing_media` view (rewrite), `mobile_listings` view (rewrite), `notify_saved_search_matches()` (rewrite), `owner_create_listing()` (rewrite), `owner_delete_listing()` (rewrite), `submit_offer()` (rewrite) |
| `listings.is_single_unit` | `owner_get_single_unit()` (drop), `owner_set_single_unit()` (drop), `report_fall_through()` (rewrite), `submit_offer()` (rewrite) |
| `listings.last_owner_contact_at` | — |
| `listings.last_verified_at` | — |
| `listings.listing_source` | `owner_create_listing()` (rewrite) |
| `listings.listing_tier` | `mobile_listings` view (rewrite), `owner_create_listing()` (rewrite) |
| `listings.local_broker_id` | `confirm_offer_draft()` (rewrite), `get_offer_contact()` (rewrite), `get_offer_thread()` (rewrite), `owner_list_offers()` (rewrite), `report_fall_through()` (rewrite), `submit_offer()` (rewrite), `withdraw_offer()` (rewrite) |
| `listings.ownership_verification_status` | `mobile_listings` view (rewrite) |
| `listings.reverification_flagged_at` | — |
| `listings.sourcing_admin_id` | — |
| `profiles.assignment_status` | `_profile_active()` (rewrite), `_require_staff()` (rewrite) |
| `profiles.identity_verification_status` | `become_owner()` (rewrite), `handle_new_user()` (drop) |
| `profiles.identity_verified_at` | — |
| `profiles.is_owner` | `become_owner()` (rewrite), `owner_create_listing()` (rewrite) |
| `system_configuration.anti_leakage_threshold_etb` | `set_listing_high_value()` (drop) |
| `system_configuration.contact_attempt_ttl_hours` | `create_inquiry()` (rewrite) |
| `system_configuration.fomo_duration_days` | — |
| `system_configuration.ghost_exit_calls` | `_cfg()` (rewrite) |
| `system_configuration.ghost_exit_days` | `_cfg()` (rewrite) |
| `system_configuration.intake_abandon_days` | — |
| `system_configuration.intake_sla_minutes` | — |
| `system_configuration.lease_renewal_lead_days` | `_cfg()` (rewrite) |
| `system_configuration.offer_ghost_hours` | `_cfg()` (rewrite) |
| `system_configuration.offer_reminder_hours` | `_cfg()` (rewrite) |
| `system_configuration.requirement_budget_band_pct` | `_cfg()` (rewrite) |
| `system_configuration.requirement_expiry_days` | — |
| `system_configuration.reserve_ttl_hours` | `_cfg()` (rewrite) |
| `system_configuration.variance_tolerance_pct` | `_cfg()` (rewrite) |

**Spec columns not found on the replica** (the spec lists them but the live schema has no such column): `sub_cities.subcity_phone_number`.

## 9. Enum types

| Type | Columns in archived tables | Columns in kept tables | In function signatures | Verdict | When | Reason |
|---|---:|---:|---:|---|---|---|
| `ActivityDirection` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ActivityType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `AdjustmentKind` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `AdjustmentStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `AdvisorChangeReason` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `AgreementCodeStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `AgreementEventType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `AgreementStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `AssignmentStatus` | 1 | 1 | 0 | drop | S2.3 | only profiles.assignment_status is left on it, and S2.3 drops that |
| `BrokerTier` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `CalendarSlotType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `CallDisposition` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `CompanyPaymentAccountKind` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ContactKind` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ContractType` | 2 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `CustomerContactChannel` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `CustomerStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `DealVerificationStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `DisputeResolution` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `DisputeSubjectType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `FollowUpReason` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `FollowUpStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `InquiryChannel` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `InquiryOutcome` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `InvoiceStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `LedgerEntryType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `LegalDocumentType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ListerVerificationOutcome` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ListerVerificationTaskStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ListerVerificationTrigger` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ListingSource` | 2 | 1 | 0 | drop | S2.3 | only listings.listing_source is left on it, and S2.3 drops that |
| `ListingTier` | 0 | 1 | 0 | drop | S2.3 | only listings.listing_tier is left on it, and S2.3 drops that |
| `OccupantType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `OfferActorRole` | 2 | 0 | 2 | drop | S2.2 | only archived tables use it |
| `OfferActorType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `OfferCloseReason` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `OfferEventType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `OfferStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `OnBehalfActionOutcome` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `OnBehalfActionType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `OnBehalfParty` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `PaymentChannel` | 4 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `PaymentStatus` | 2 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `PayoutStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `PayoutType` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `PreferredLanguage` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `RenewalStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `RequirementCloseReason` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `RequirementListingSource` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `RequirementListingStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `RequirementStatus` | 1 | 0 | 2 | drop | S2.2 | only archived tables use it |
| `ReservationConflictStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ShowingCancelReason` | 1 | 0 | 2 | drop | S2.2 | only archived tables use it |
| `ShowingOutcome` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `ShowingStatus` | 1 | 0 | 1 | drop | S2.2 | only archived tables use it |
| `TenantConfirmationStatus` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `VerifiedVia` | 1 | 0 | 0 | drop | S2.2 | only archived tables use it |
| `AuditAction` | 0 | 1 | 0 | rewrite | S2.3 | becomes text + CHECK so old values stay readable |
| `ConstructionStatus` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `ListingPurpose` | 1 | 1 | 0 | keep |  | a kept table uses it |
| `ListingReportStatus` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `ListingStatus` | 0 | 1 | 4 | rewrite | S2.3 | enum swap to the v2 statuses |
| `MediaAssetStatus` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `MediaProvider` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `MediaType` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `MediaUploadSource` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `NotificationChannel` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `NotificationStatus` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `PropertyType` | 0 | 1 | 0 | keep |  | a kept table uses it |
| `UserRole` | 2 | 1 | 1 | rewrite | S2.3 | enum swap to admin, moderator, finance, user (R8) |
| `VerificationStatus` | 2 | 2 | 0 | rewrite | S2.3 | v2 values: submitted, approved, rejected, revoked |
| `WatermarkStatus` | 0 | 1 | 0 | keep |  | a kept table uses it |

## 10. What is broken between S2.2 and S2.3/S2.4

Objects that stay after the S2.2 DROP plan but still name an archived table, a dropped function or a dropped column. They run (plpgsql does not check names until execution) but fail the first time they touch the missing object. S2.2 and S2.3 therefore ship in **one** production deploy (S2.6 already says "archive + core"); a replica rehearsal of S2.2 alone must expect these.

| Object | Still names | Fixed in |
|---|---|---|
| `cancel_my_requirement()` (rewrite) | tables: property_requirements / functions: _actor_customer(), _transition_requirement() | S2.2 |
| `cancel_showing()` (rewrite) | tables: showing_requests / functions: _actor_customer(), _cancel_showing() | S2.2 |
| `confirm_offer_draft()` (rewrite) | tables: offer_events, offers, requirement_listings / functions: _actor_customer(), _notify_offer_advisor(), _transition_offer() | S2.2 |
| `confirm_showing()` (rewrite) | tables: showing_requests / functions: _actor_customer() | S2.2 |
| `create_find_me_request()` (rewrite) | tables: inquiries / functions: _create_requirement(), _find_or_create_customer() | S2.2 |
| `create_inquiry()` (rewrite) | tables: inquiries, requirement_listings / functions: _actor_customer(), _find_or_create_customer(), _find_or_create_requirement() | S2.2 |
| `get_boost_options()` (rewrite) | tables: boost_bank_accounts, boost_packages | S2.2 |
| `get_broker_status()` (rewrite) | tables: broker_applications | S2.2 |
| `get_my_appointments()` (rewrite) | tables: property_requirements, showing_requests / functions: _actor_customer() | S2.2 |
| `get_my_boost_requests()` (rewrite) | tables: boost_packages, listing_boost_records | S2.2 |
| `get_my_offers()` (rewrite) | tables: customers, offers, property_requirements | S2.2 |
| `get_my_requirements()` (rewrite) | tables: offers, property_requirements, requirement_areas, requirement_listings, showing_requests / functions: _actor_customer() | S2.2 |
| `get_offer_contact()` (rewrite) | tables: customers, offers, property_requirements / functions: _offer_party() | S2.2 |
| `get_offer_thread()` (rewrite) | tables: customers, offer_events, offers, property_requirements / functions: _offer_party() | S2.2 |
| `get_public_offer_counts()` (rewrite) | tables: offers | S2.2 |
| `owner_clear_deal()` (rewrite) | functions: _set_listing_deal() | S2.2 |
| `owner_create_listing()` (rewrite) | functions: _set_listing_deal() | S2.2, S2.3 |
| `owner_delete_listing()` (rewrite) | tables: offers / functions: _assert_listing_withdrawable() | S2.2 |
| `owner_list_offers()` (rewrite) | tables: customers, offers, property_requirements | S2.2 |
| `owner_update_listing()` (rewrite) | functions: _set_listing_deal() | S2.2, S2.3 |
| `report_fall_through()` (rewrite) | tables: customers, offer_events, offers / functions: _notify_offer_advisor(), _offer_actor_role(), _offer_party(), _release_reservation(), _transition_offer() | S2.2 |
| `request_boost()` (rewrite) | tables: boost_bank_accounts, boost_packages, listing_boost_records | S2.2 |
| `respond_offer()` (rewrite) | tables: offers / functions: _apply_offer_response(), _offer_actor_role(), _offer_party() | S2.2 |
| `submit_offer()` (rewrite) | tables: inquiries, offer_events, offers, property_requirements / functions: _check_offer_terms(), _find_or_create_customer(), _find_or_create_requirement(), _notify_offer_advisor(), _offer_requirement_ready() | S2.2 |
| `withdraw_offer()` (rewrite) | tables: offer_events, offers / functions: _notify_offer_advisor(), _offer_party(), _transition_offer() | S2.2 |

## 11. The ordered DROP plan (S2.2)

The statements below are exactly what `v2-sql-dependencies.sh --rehearse` runs, in this order, inside a transaction it rolls back. There is no `CASCADE`: a dependency this analysis missed makes a statement fail with the object named.

**Step 1: rewrites that must land before any drop** (their bodies are S2.2 work; the objects stay, so nothing below can drop what they read):

- `mobile_listings` (view): S2.2: deal_price and deal_expires_at become typed NULLs (the view reads listing_current_deals, so it must change before listing_promotions can go; marketplace-app v1 still selects both). S2.3: drop the columns S2.3 removes. S2.4: badges and agency columns
- `become_owner` (function): compat window: 410 gone_upgrade_required stub (it also writes profiles.is_owner, which S2.3 drops)
- `cancel_my_requirement` (function): compat window: 410 gone_upgrade_required stub
- `cancel_showing` (function): compat window: 410 gone_upgrade_required stub
- `confirm_offer_draft` (function): compat window: 410 gone_upgrade_required stub
- `confirm_showing` (function): compat window: 410 gone_upgrade_required stub
- `create_find_me_request` (function): compat window: 410 gone_upgrade_required stub
- `create_inquiry` (function): compat window: 410 gone_upgrade_required stub
- `get_boost_options` (function): compat window: 410 gone_upgrade_required stub
- `get_broker_status` (function): marketplace-app's auth bootstrap still calls it; broker_applications is archived, so application_status returns NULL
- `get_my_appointments` (function): compat window: 410 gone_upgrade_required stub
- `get_my_boost_requests` (function): compat window: 410 gone_upgrade_required stub
- `get_my_offers` (function): compat window: 410 gone_upgrade_required stub
- `get_my_requirements` (function): compat window: 410 gone_upgrade_required stub
- `get_offer_contact` (function): compat window: 410 gone_upgrade_required stub
- `get_offer_thread` (function): compat window: 410 gone_upgrade_required stub
- `get_public_offer_counts` (function): compat window: 410 gone_upgrade_required stub
- `owner_clear_deal` (function): compat window: 410 gone_upgrade_required stub
- `owner_create_listing` (function): calls _set_listing_deal (dropped in S2.2) and writes columns S2.3 drops
- `owner_delete_listing` (function): checks open offers in the archived offers table; v2 has none until S5.2
- `owner_list_offers` (function): compat window: 410 gone_upgrade_required stub
- `owner_update_listing` (function): calls _set_listing_deal (dropped in S2.2) and writes columns S2.3 drops
- `report_fall_through` (function): compat window: 410 gone_upgrade_required stub
- `request_boost` (function): compat window: 410 gone_upgrade_required stub
- `respond_offer` (function): compat window: 410 gone_upgrade_required stub
- `submit_offer` (function): compat window: 410 gone_upgrade_required stub
- `withdraw_offer` (function): compat window: 410 gone_upgrade_required stub

```sql
BEGIN;

-- step 2: foreign key listings.fk_listings_local_broker
ALTER TABLE public.listings DROP CONSTRAINT fk_listings_local_broker;

-- step 2: foreign key listings.fk_listings_sourcing_admin
ALTER TABLE public.listings DROP CONSTRAINT fk_listings_sourcing_admin;

-- step 3: views
DROP VIEW public.listing_current_deals, public.listing_current_reservations;

-- step 4: policy offer_events.offer_events_participant_select
DROP POLICY offer_events_participant_select ON public.offer_events;

-- step 4: policy offers.offers_participant_select
DROP POLICY offers_participant_select ON public.offers;

-- step 5: trigger listings.trg_listing_deal_below_price
DROP TRIGGER trg_listing_deal_below_price ON public.listings;

-- step 5: trigger listings.trg_listing_unavailable_cascade
DROP TRIGGER trg_listing_unavailable_cascade ON public.listings;

-- step 5: trigger profiles.trg_profile_staff_assignment
DROP TRIGGER trg_profile_staff_assignment ON public.profiles;

-- step 5: trigger activities.trg_backfill_only_activities
DROP TRIGGER trg_backfill_only_activities ON public.activities;

-- step 5: trigger activities.trg_requirement_touch_activity
DROP TRIGGER trg_requirement_touch_activity ON public.activities;

-- step 5: trigger advisor_profiles.trg_advisor_staff_assignment
DROP TRIGGER trg_advisor_staff_assignment ON public.advisor_profiles;

-- step 5: trigger agreement_codes.trg_agreement_code_transition_guard
DROP TRIGGER trg_agreement_code_transition_guard ON public.agreement_codes;

-- step 5: trigger agreements.trg_agreement_rules
DROP TRIGGER trg_agreement_rules ON public.agreements;

-- step 5: trigger agreements.trg_agreement_transition_guard
DROP TRIGGER trg_agreement_transition_guard ON public.agreements;

-- step 5: trigger city_admin_profiles.trg_city_admin_staff_assignment
DROP TRIGGER trg_city_admin_staff_assignment ON public.city_admin_profiles;

-- step 5: trigger city_finance_profiles.trg_city_finance_staff_assignment
DROP TRIGGER trg_city_finance_staff_assignment ON public.city_finance_profiles;

-- step 5: trigger customers.trg_customer_transition_guard
DROP TRIGGER trg_customer_transition_guard ON public.customers;

-- step 5: trigger inquiries.trg_backfill_only_inquiries
DROP TRIGGER trg_backfill_only_inquiries ON public.inquiries;

-- step 5: trigger inquiries.trg_customer_merged_readonly_inquiry
DROP TRIGGER trg_customer_merged_readonly_inquiry ON public.inquiries;

-- step 5: trigger inquiries.trg_requirement_touch_inquiry
DROP TRIGGER trg_requirement_touch_inquiry ON public.inquiries;

-- step 5: trigger invoices.trg_lock_invoice_identity
DROP TRIGGER trg_lock_invoice_identity ON public.invoices;

-- step 5: trigger listing_transactions.trg_deal_agreed_variance
DROP TRIGGER trg_deal_agreed_variance ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_deal_transition_guard
DROP TRIGGER trg_deal_transition_guard ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_lock_txn_financials
DROP TRIGGER trg_lock_txn_financials ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_notify_listing_transaction_change
DROP TRIGGER trg_notify_listing_transaction_change ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_txn_geo
DROP TRIGGER trg_txn_geo ON public.listing_transactions;

-- step 5: trigger local_broker_profiles.trg_local_broker_staff_assignment
DROP TRIGGER trg_local_broker_staff_assignment ON public.local_broker_profiles;

-- step 5: trigger offer_events.trg_requirement_touch_offer_event
DROP TRIGGER trg_requirement_touch_offer_event ON public.offer_events;

-- step 5: trigger offers.trg_customer_blocked_offer
DROP TRIGGER trg_customer_blocked_offer ON public.offers;

-- step 5: trigger offers.trg_customer_merged_readonly_offer
DROP TRIGGER trg_customer_merged_readonly_offer ON public.offers;

-- step 5: trigger offers.trg_offer_transition_guard
DROP TRIGGER trg_offer_transition_guard ON public.offers;

-- step 5: trigger payout_requests.trg_payout_dispute_hold
DROP TRIGGER trg_payout_dispute_hold ON public.payout_requests;

-- step 5: trigger payout_requests.trg_payout_geo
DROP TRIGGER trg_payout_geo ON public.payout_requests;

-- step 5: trigger payout_requests.trg_payout_transition_guard
DROP TRIGGER trg_payout_transition_guard ON public.payout_requests;

-- step 5: trigger property_requirements.trg_customer_blocked_requirement
DROP TRIGGER trg_customer_blocked_requirement ON public.property_requirements;

-- step 5: trigger property_requirements.trg_customer_merged_readonly_requirement
DROP TRIGGER trg_customer_merged_readonly_requirement ON public.property_requirements;

-- step 5: trigger property_requirements.trg_notify_requirement_change
DROP TRIGGER trg_notify_requirement_change ON public.property_requirements;

-- step 5: trigger property_requirements.trg_requirement_transition_guard
DROP TRIGGER trg_requirement_transition_guard ON public.property_requirements;

-- step 5: trigger requirement_advisor_events.trg_backfill_only_requirement_advisor_events
DROP TRIGGER trg_backfill_only_requirement_advisor_events ON public.requirement_advisor_events;

-- step 5: trigger showing_requests.trg_requirement_touch_showing
DROP TRIGGER trg_requirement_touch_showing ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_executor_audit
DROP TRIGGER trg_showing_executor_audit ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_executor_rules
DROP TRIGGER trg_showing_executor_rules ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_transition_guard
DROP TRIGGER trg_showing_transition_guard ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showings_geo
DROP TRIGGER trg_showings_geo ON public.showing_requests;

-- step 5: trigger staff_assignments.trg_staff_assignment_to_profile
DROP TRIGGER trg_staff_assignment_to_profile ON public.staff_assignments;

-- step 5: trigger subcity_admin_profiles.trg_subcity_admin_staff_assignment
DROP TRIGGER trg_subcity_admin_staff_assignment ON public.subcity_admin_profiles;

-- step 6: functions
DROP FUNCTION public._active_advisor(p_profile uuid),
    public._actor_customer(),
    public._agreement_capturers(p_offer uuid),
    public._apply_offer_response(p_offer uuid, p_role "OfferActorRole", p_action text, p_amount numeric, p_actor uuid, p_agent uuid, p_call_record uuid),
    public._assert_listing_withdrawable(p_listing uuid),
    public._assign_requirement_advisor(p_requirement uuid, p_advisor uuid, p_reason "AdvisorChangeReason", p_actor uuid, p_note text, p_expected_current uuid),
    public._assign_showing_executor(p_showing uuid, p_executor uuid, p_actor uuid, p_slot_start timestamp with time zone),
    public._assign_waiting_requirements(p_sub_city uuid),
    public._assignment_chain(p_listing uuid),
    public._bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid),
    public._broker_tier(p_broker uuid),
    public._cancel_showing(p_showing uuid, p_reason "ShowingCancelReason", p_actor uuid, p_note text),
    public._check_offer_terms(p_price numeric, p_amount numeric, p_occupants integer, p_move_in date, p_move_in_end date),
    public._create_requirement(p_customer uuid, p_criteria jsonb, p_actor uuid),
    public._customer_survivor(p_customer uuid),
    public._deal_agreed_variance(p_offer uuid, p_closing numeric),
    public._designated_closer(p_listing uuid),
    public._executor_candidates(p_requirement uuid, p_listing uuid),
    public._expire_stale_requirements(p_active_days integer, p_abandon_days integer),
    public._extend_reservation(p_listing uuid, p_by uuid, p_extension interval),
    public._find_or_create_customer(p_profile_id uuid, p_phone text, p_whatsapp text, p_telegram text, p_email text, p_name text, p_actor uuid),
    public._find_or_create_requirement(p_customer uuid, p_listing uuid, p_channel "InquiryChannel", p_actor uuid),
    public._guest_hash(p_value text, p_salt text),
    public._guest_offer_authority(p_uid uuid, p_requirement uuid),
    public._is_my_customer(p_customer uuid),
    public._issue_offer_guest_token(p_offer uuid, p_actor uuid, p_token text),
    public._link_customer_profile(p_profile_id uuid),
    public._listing_unavailable_cascade(p_listing uuid, p_actor uuid),
    public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone),
    public._normalize_requirement_criteria(p_criteria jsonb, p_fallback_city uuid),
    public._notify_offer_advisor(p_offer uuid, p_template text, p_title text, p_body text, p_skip uuid[]),
    public._offer_actor_role(p_side text),
    public._offer_party(p_offer uuid, p_uid uuid),
    public._offer_requirement_ready(p_requirement uuid, p_actor uuid),
    public._open_reservation(p_listing uuid, p_agreement uuid, p_reserved_at timestamp with time zone),
    public._register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_serial text),
    public._reject_open_payouts(p_transaction_id uuid),
    public._release_reservation(p_listing uuid, p_reason text),
    public._require_agreement_capturer(p_agreement uuid, p_step text),
    public._require_broker(),
    public._require_showing_executor(p_showing uuid),
    public._requirement_advisor_candidates(p_requirement uuid),
    public._requirement_terminal_cascade(p_requirement uuid, p_to "RequirementStatus", p_deal uuid, p_actor uuid),
    public._reschedule_showing(p_showing uuid, p_start timestamp with time zone, p_actor uuid),
    public._set_listing_deal(p_listing uuid, p_price numeric, p_expires_at timestamp with time zone),
    public._slot_bounds(p_date date, p_idx integer, OUT start_at timestamp with time zone, OUT end_at timestamp with time zone),
    public._slot_index(p_ts timestamp with time zone),
    public._staff_active(p_profile uuid, p_role "UserRole"),
    public._store_customer_phone_otp(p_requirement uuid, p_actor uuid, p_code text),
    public._transition_agreement(p_id uuid, p_to "AgreementStatus", p_from "AgreementStatus"),
    public._transition_agreement_code(p_id uuid, p_to "AgreementCodeStatus", p_from "AgreementCodeStatus"),
    public._transition_customer(p_id uuid, p_to "CustomerStatus", p_actor uuid, p_reason text),
    public._transition_deal(p_id uuid, p_to "DealVerificationStatus", p_from "DealVerificationStatus"),
    public._transition_offer(p_id uuid, p_to "OfferStatus", p_actor uuid, p_close_reason "OfferCloseReason"),
    public._transition_payout(p_id uuid, p_to "PayoutStatus", p_from "PayoutStatus"),
    public._transition_requirement(p_id uuid, p_to "RequirementStatus", p_actor uuid, p_reason "RequirementCloseReason", p_note text, p_deal uuid),
    public._transition_showing(p_id uuid, p_to "ShowingStatus", p_actor uuid, p_cancel_reason "ShowingCancelReason"),
    public._trg_deal_agreed_variance(),
    public._trg_payout_dispute_hold(),
    public._update_requirement_criteria(p_requirement uuid, p_patch jsonb, p_actor uuid),
    public._warn_expiring_requirements(p_active_days integer, p_warn_days integer),
    public.abandon_deal(p_deal_id uuid, p_reason text),
    public.apply_for_broker(p_phone text, p_sub_city_id uuid, p_note text),
    public.approve_boost(p_id uuid),
    public.block_broker_slot(p_date date, p_slot_index integer, p_type text),
    public.broker_delete_listing_video(p_media_id uuid),
    public.broker_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer),
    public.cancel_guest_offer_draft(p_offer_id uuid),
    public.capture_signed_agreement(p_offer_id uuid, p_client_draft_id text, p_payload jsonb, p_photo_key text, p_file_hash text, p_code_serial text),
    public.clear_broker_deal(p_id uuid),
    public.close_broker_deal_v2(p_offer_id uuid, p_payload jsonb),
    public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text),
    public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean),
    public.confirm_guest_offer(p_token text),
    public.delete_broker_listing(p_id uuid),
    public.draft_offer(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date),
    public.draft_offer_for_guest(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date, p_call_reference text),
    public.fn_agreement_rules(),
    public.fn_customer_blocked(),
    public.fn_customer_merged_readonly(),
    public.fn_guard_backfill_only(),
    public.fn_listing_deal_below_price(),
    public.fn_listing_unavailable_cascade(),
    public.fn_lock_invoice_identity(),
    public.fn_lock_transaction_financials(),
    public.fn_notify_listing_transaction_change(),
    public.fn_notify_requirement_change(),
    public.fn_per_role_to_staff_assignment(),
    public.fn_profile_to_staff_assignment(),
    public.fn_requirement_touch(),
    public.fn_set_geo_from_listing(),
    public.fn_set_geo_from_transaction(),
    public.fn_showing_executor_audit(),
    public.fn_showing_executor_rules(),
    public.fn_staff_assignment_to_profile(),
    public.get_broker_context(),
    public.get_broker_dashboard(),
    public.get_broker_deal(p_payout_id uuid),
    public.get_broker_listing(p_id uuid),
    public.get_broker_notifications(),
    public.get_broker_showing(p_showing_id uuid),
    public.get_deal_commission_preview_v2(p_offer_id uuid, p_closing_price numeric, p_contract_type text),
    public.get_guest_offer_for_token(p_token text),
    public.get_legacy_record(p_source_table text, p_source_id uuid),
    public.get_my_last_broker_application(),
    public.get_offer_agreement(p_offer_id uuid),
    public.list_broker_deals(p_bucket text),
    public.list_broker_listings(p_status text),
    public.list_broker_slots(p_from date, p_to date),
    public.list_deal_payment_accounts_v2(p_offer_id uuid),
    public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone),
    public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone),
    public.mark_all_broker_notifications_read(),
    public.mark_broker_notification_read(p_id uuid),
    public.notify_overdue_showings(),
    public.raise_dispute(p_subject_type text, p_subject_id uuid, p_reason text),
    public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_code_serial text),
    public.reject_boost(p_id uuid),
    public.renew_broker_listing(p_id uuid),
    public.request_broker_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text),
    public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer),
    public.resolve_requirement_advisor(p_requirement uuid),
    public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric, p_call_outcome text, p_verbal_consent text, p_call_reference text),
    public.resubmit_broker_deal(p_deal_id uuid, p_payload jsonb),
    public.save_agreement_draft(p_client_draft_id text, p_payload jsonb),
    public.set_broker_listing_status(p_id uuid, p_status text),
    public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric),
    public.submit_broker_application(p_payload jsonb),
    public.submit_offer_on_behalf(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date, p_call_reference text),
    public.unblock_broker_slot(p_slot_id uuid),
    public.update_partner_profile(p_full_name text, p_avatar_url text),
    public.upsert_broker_listing(p_id uuid, p_payload jsonb),
    public.verify_broker_showing_code(p_showing_id uuid, p_code text),
    public.verify_customer_phone_otp(p_requirement_id uuid, p_code text);

-- step 7: tables
DROP TABLE public.activities,
    public.advisor_profiles,
    public.agreement_code_batches,
    public.agreement_codes,
    public.agreement_events,
    public.agreements,
    public.boost_bank_accounts,
    public.boost_packages,
    public.broker_applications,
    public.calendar_slots,
    public.city_admin_profiles,
    public.city_finance_profiles,
    public.commission_rule_proposals,
    public.commission_rules,
    public.company_payment_accounts,
    public.customer_contacts,
    public.customer_phone_otps,
    public.customers,
    public.disputes,
    public.follow_ups,
    public.inquiries,
    public.intake_city_assignments,
    public.invoices,
    public.lease_contracts,
    public.ledger_adjustments,
    public.legacy_crm_archive,
    public.legacy_record_map,
    public.legal_documents,
    public.lister_verification_tasks,
    public.listing_boost_records,
    public.listing_promotions,
    public.listing_reservations,
    public.listing_transactions,
    public.local_broker_profiles,
    public.offer_events,
    public.offer_guest_tokens,
    public.offers,
    public.on_behalf_actions,
    public.ownership_verifications,
    public.payments,
    public.payout_requests,
    public.property_requirements,
    public.requirement_advisor_events,
    public.requirement_areas,
    public.requirement_listings,
    public.reservation_conflicts,
    public.showing_requests,
    public.staff_assignments,
    public.subcity_admin_profiles,
    public.transaction_ledger_entries;

-- step 8: types
DROP TYPE public."ActivityDirection",
    public."ActivityType",
    public."AdjustmentKind",
    public."AdjustmentStatus",
    public."AdvisorChangeReason",
    public."AgreementCodeStatus",
    public."AgreementEventType",
    public."AgreementStatus",
    public."BrokerTier",
    public."CalendarSlotType",
    public."CallDisposition",
    public."CompanyPaymentAccountKind",
    public."ContactKind",
    public."ContractType",
    public."CustomerContactChannel",
    public."CustomerStatus",
    public."DealVerificationStatus",
    public."DisputeResolution",
    public."DisputeSubjectType",
    public."FollowUpReason",
    public."FollowUpStatus",
    public."InquiryChannel",
    public."InquiryOutcome",
    public."InvoiceStatus",
    public."LedgerEntryType",
    public."LegalDocumentType",
    public."ListerVerificationOutcome",
    public."ListerVerificationTaskStatus",
    public."ListerVerificationTrigger",
    public."OccupantType",
    public."OfferActorRole",
    public."OfferActorType",
    public."OfferCloseReason",
    public."OfferEventType",
    public."OfferStatus",
    public."OnBehalfActionOutcome",
    public."OnBehalfActionType",
    public."OnBehalfParty",
    public."PaymentChannel",
    public."PaymentStatus",
    public."PayoutStatus",
    public."PayoutType",
    public."PreferredLanguage",
    public."RenewalStatus",
    public."RequirementCloseReason",
    public."RequirementListingSource",
    public."RequirementListingStatus",
    public."RequirementStatus",
    public."ReservationConflictStatus",
    public."ShowingCancelReason",
    public."ShowingOutcome",
    public."ShowingStatus",
    public."TenantConfirmationStatus",
    public."VerifiedVia";

COMMIT;
```

### Dropped later, with their column or enum (S2.3 / S2.4)

| Object | Kind | When | Reason |
|---|---|---|---|
| `AssignmentStatus` | enum | S2.3 | only profiles.assignment_status is left on it, and S2.3 drops that |
| `ListingSource` | enum | S2.3 | only listings.listing_source is left on it, and S2.3 drops that |
| `ListingTier` | enum | S2.3 | only listings.listing_tier is left on it, and S2.3 drops that |
| `handle_new_user()` | function | S2.3 | Supabase-era trigger function; writes profiles.identity_verification_status and role 'tenant'. Verified: packages/auth/src/identity.ts creates profiles in TypeScript and its header says the self-hosted target already dropped the trigger and left this function orphaned. Production (still Supabase-origin) has both |
| `owner_get_single_unit()` | function | S2.3 | reads listings.is_single_unit; not mapped in apps/api |
| `owner_set_single_unit()` | function | S2.3 | writes listings.is_single_unit; not mapped in apps/api |
| `set_listing_high_value()` | function | S2.3 | writes listings.is_high_value from the anti-leakage threshold; both go in S2.3 |
| `identity_verifications` | table | S2.3 | kept in the spec table but replaced by verifications; S2.3 migrates the approved rows first, then drops it. No SQL object depends on it |
| `auth.users.on_auth_user_created` | trigger | S2.3 | Supabase-era hook on auth.users; calls handle_new_user. Already gone on the self-hosted target (identity.ts header); still present in the Supabase-origin schema this replica was built from |
| `listings.trg_set_listing_high_value` | trigger | S2.3 | writes listings.is_high_value, which S2.3 drops |

## 12. Rehearsal

Run on `gezalink_s21` inside `BEGIN … ROLLBACK`; each statement ran in its own subtransaction, so every failure is listed, not just the first.

| Plan step | Result | Error |
|---|---|---|
| `foreign key listings.fk_listings_local_broker` | ok |  |
| `foreign key listings.fk_listings_sourcing_admin` | ok |  |
| `views` | ok |  |
| `policy offer_events.offer_events_participant_select` | ok |  |
| `policy offers.offers_participant_select` | ok |  |
| `trigger listings.trg_listing_deal_below_price` | ok |  |
| `trigger listings.trg_listing_unavailable_cascade` | ok |  |
| `trigger profiles.trg_profile_staff_assignment` | ok |  |
| `trigger activities.trg_backfill_only_activities` | ok |  |
| `trigger activities.trg_requirement_touch_activity` | ok |  |
| `trigger advisor_profiles.trg_advisor_staff_assignment` | ok |  |
| `trigger agreement_codes.trg_agreement_code_transition_guard` | ok |  |
| `trigger agreements.trg_agreement_rules` | ok |  |
| `trigger agreements.trg_agreement_transition_guard` | ok |  |
| `trigger city_admin_profiles.trg_city_admin_staff_assignment` | ok |  |
| `trigger city_finance_profiles.trg_city_finance_staff_assignment` | ok |  |
| `trigger customers.trg_customer_transition_guard` | ok |  |
| `trigger inquiries.trg_backfill_only_inquiries` | ok |  |
| `trigger inquiries.trg_customer_merged_readonly_inquiry` | ok |  |
| `trigger inquiries.trg_requirement_touch_inquiry` | ok |  |
| `trigger invoices.trg_lock_invoice_identity` | ok |  |
| `trigger listing_transactions.trg_deal_agreed_variance` | ok |  |
| `trigger listing_transactions.trg_deal_transition_guard` | ok |  |
| `trigger listing_transactions.trg_lock_txn_financials` | ok |  |
| `trigger listing_transactions.trg_notify_listing_transaction_change` | ok |  |
| `trigger listing_transactions.trg_txn_geo` | ok |  |
| `trigger local_broker_profiles.trg_local_broker_staff_assignment` | ok |  |
| `trigger offer_events.trg_requirement_touch_offer_event` | ok |  |
| `trigger offers.trg_customer_blocked_offer` | ok |  |
| `trigger offers.trg_customer_merged_readonly_offer` | ok |  |
| `trigger offers.trg_offer_transition_guard` | ok |  |
| `trigger payout_requests.trg_payout_dispute_hold` | ok |  |
| `trigger payout_requests.trg_payout_geo` | ok |  |
| `trigger payout_requests.trg_payout_transition_guard` | ok |  |
| `trigger property_requirements.trg_customer_blocked_requirement` | ok |  |
| `trigger property_requirements.trg_customer_merged_readonly_requirement` | ok |  |
| `trigger property_requirements.trg_notify_requirement_change` | ok |  |
| `trigger property_requirements.trg_requirement_transition_guard` | ok |  |
| `trigger requirement_advisor_events.trg_backfill_only_requirement_advisor_events` | ok |  |
| `trigger showing_requests.trg_requirement_touch_showing` | ok |  |
| `trigger showing_requests.trg_showing_executor_audit` | ok |  |
| `trigger showing_requests.trg_showing_executor_rules` | ok |  |
| `trigger showing_requests.trg_showing_transition_guard` | ok |  |
| `trigger showing_requests.trg_showings_geo` | ok |  |
| `trigger staff_assignments.trg_staff_assignment_to_profile` | ok |  |
| `trigger subcity_admin_profiles.trg_subcity_admin_staff_assignment` | ok |  |
| `functions` | ok |  |
| `tables` | ok |  |
| `types` | ok |  |

**49 statements, 0 failed.** Inside the transaction, tables went 77 → 27, views 5 → 3, functions 206 → 72, and the public schema then held 6 triggers and 4 policies. The transaction was rolled back; the replica is unchanged.

**Objects that still name something the plan removed (25):** these are §10 seen from the live catalog after the plan. The two lists agree exactly.

| Object | Still names |
|---|---|
| `cancel_my_requirement()` | table: property_requirements; function: _actor_customer(), _transition_requirement() |
| `cancel_showing()` | table: showing_requests; function: _actor_customer(), _cancel_showing() |
| `confirm_offer_draft()` | table: offer_events, offers, requirement_listings; function: _actor_customer(), _notify_offer_advisor(), _transition_offer() |
| `confirm_showing()` | table: showing_requests; function: _actor_customer() |
| `create_find_me_request()` | table: inquiries; function: _create_requirement(), _find_or_create_customer() |
| `create_inquiry()` | table: inquiries, requirement_listings; function: _actor_customer(), _find_or_create_customer(), _find_or_create_requirement() |
| `get_boost_options()` | table: boost_bank_accounts, boost_packages |
| `get_broker_status()` | table: broker_applications |
| `get_my_appointments()` | table: property_requirements, showing_requests; function: _actor_customer() |
| `get_my_boost_requests()` | table: boost_packages, listing_boost_records |
| `get_my_offers()` | table: customers, offers, property_requirements |
| `get_my_requirements()` | table: offers, property_requirements, requirement_areas, requirement_listings, showing_requests; function: _actor_customer() |
| `get_offer_contact()` | table: customers, offers, property_requirements; function: _offer_party() |
| `get_offer_thread()` | table: customers, offer_events, offers, property_requirements; function: _offer_party() |
| `get_public_offer_counts()` | table: offers |
| `owner_clear_deal()` | function: _set_listing_deal() |
| `owner_create_listing()` | function: _set_listing_deal() |
| `owner_delete_listing()` | table: offers; function: _assert_listing_withdrawable() |
| `owner_list_offers()` | table: customers, offers, property_requirements |
| `owner_update_listing()` | function: _set_listing_deal() |
| `report_fall_through()` | table: customers, offer_events, offers; function: _notify_offer_advisor(), _offer_actor_role(), _offer_party(), _release_reservation(), _transition_offer() |
| `request_boost()` | table: boost_bank_accounts, boost_packages, listing_boost_records |
| `respond_offer()` | table: offers; function: _apply_offer_response(), _offer_actor_role(), _offer_party() |
| `submit_offer()` | table: inquiries, offer_events, offers, property_requirements; function: _check_offer_terms(), _find_or_create_customer(), _find_or_create_requirement(), _notify_offer_advisor(), _offer_requirement_ready() |
| `withdraw_offer()` | table: offer_events, offers; function: _notify_offer_advisor(), _offer_party(), _transition_offer() |

<!-- END GENERATED -->
