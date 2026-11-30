# Spec: removal inventory

Everything deleted by v2 (D2, D3, R3, R4), grouped by layer. The paths are from the tree as of 2026-11-30, so **re-check each one before deleting it** (the tree has uncommitted work, see Stage 0.1). Each group says which stage removes it.

Convention: "hide" = the route or entry point is put behind a disabled flag first. "Delete" = the code is removed. Code is only deleted after its flag has been off in production for one release.

## 1. Clients

| Item | Stage |
|---|---|
| `partner-app/` (whole directory), `.github/workflows/partner-ci.yml`, the `file:` link of `packages/api-client` from partner-app | 1.2 |
| A final partner-app build that shows only "Gezalink Partner has moved: manage your listings in the Gezalink app" with store links. Then the store listing is unpublished | 1.2 |
| `marketplace-app/src/app/requests/`, `appointments/` (replaced by viewings), `discounts/`, `owner/offers.tsx` (moves into the inbox), the find-me and inquiry flows (`services/find-me.ts`, `create_inquiry` callers), `lib/requirement.ts`, `lib/appointment-*.ts` | 1.4 hide → 5.x replace → delete |
| `marketplace-app/db/` (hand-run SQL log): frozen and marked historical in its README | 1.4 |

## 2. Portal admin routes (`apps/portal/src/app/[locale]/admin/`)

| Delete | Keep / rebuild |
|---|---|
| `advisor`, `intake`, `customers`, `requirements`, `follow-ups`, `schedule`, `showings`, `offers` (v1 oversight), `agreements`, `agreement-codes`, `transactions`, `payouts`, `commission`, `finance` (v1 commission finance), `lease-contracts`, `reservation-conflicts`, `lister-verification`, `disputes`, `legacy`, `brokers`, `reports` (v1 advisor/requirement reports) | `listings` → `moderation/listings`; `listing-reports` → `moderation/reports`; `users` (rebuilt); `geography` → `locations`; `system-config` + `settings` → `settings`; `audit`; `notifications`; dashboard `page.tsx` (rebuilt); `unauthorized` |

Matching component folders under `apps/portal/components/`: `activity`, `advisor`, `agreement-codes`, `agreements`, `brokers`, `commission`, `customers`, `disputes`, `documents` (re-check: may be reused for verification documents), `finance`, `follow-ups`, `intake`, `leases`, `lister-verification`, `requirements`, `reservations`, `schedule`, `showings`, `transactions`, `reports`.

`apps/portal/lib/`: `appointment-status.ts`, `discount.ts`, `find-me-errors.ts`, `offer-status.ts` (rewritten for v2 offers), the `route-rules.ts` rules for removed roles, and the `sidebar-nav.ts` entries for removed routes.

## 3. Portal public routes (`(public)/`)

| Item | Fate |
|---|---|
| `offer-confirm/` (guest offers) | delete (R3) |
| `discounts/` | delete (R4). Redirect 301 to `/listings?sort=price_reduced` |
| `(member)/appointments` | becomes `(member)/viewings` (Stage 5.3) |
| `(member)/offers` | rebuilt for v2 offers (Stage 5.2) |
| `owner/` | becomes `(member)/dashboard/*` (Stage 3.5). `/owner` redirects to it |
| components: `guest-offer-confirm.tsx`, `negotiation-signal.tsx`, `discount-countdown.tsx`, `discounts-banner.tsx`, `find-me-dialog.tsx`, `next-viewing-banner.tsx` (rebuilt), `my-requests-list.tsx`, `appointments-list.tsx` / `appointment-detail-view.tsx` (rebuilt as viewings) | delete or rebuild as noted |

## 4. `packages/api`

| Delete | Notes |
|---|---|
| `src/domain/*`: `activities`, `advisor-queues`, `advisor-report`, `agreement-capture`, `agreement-steps`, `assignment`, `customers`, `deals`, `follow-ups`, `inquiries`, `intake-queues`, `oversight*`, `requirement-*`, `requirements`, `shortlist`, `showings`, `waiting-requirements`, `guest-offers`, `listing-availability`; v1 `offers` | `permissions.ts`, `authorize.ts`, `actor.ts`, `errors.ts` move to the new module layout and are rewritten |
| `src/actions/*`: all 10 files | replaced by `modules/*/actions.ts` |
| root files: `advisor-deals`, `agreement-codes`, `agreements`, `broker-applications`, `broker-integrity`, `brokers`, `calendar-slots`, `call-disposition`, `commission-rules`, `commission`, `company-payment-accounts`, `deal-close-messages`, `deal-integrity`, `disputes`, `finance`, `intake-settings`, `leases`, `ledger`, `legacy-record-contract`, `legacy-records`, `lister-verification*`, `listing-offers`, `payouts`, `reservations`, `role-assignment`, `subcity-field`, `subcity-profile`, `transactions`, `boost` (replaced by billing), `notify-offer`, `notify-showing` (rewritten) | `dashboard`, `reports`, `verifications`, `users`, `geography` are rewritten inside modules |
| `src/public/*`: `broker-finance`, `broker`, `guest-offer-confirm`, `inquiries`, `requirements*`, `showings`, `offers*` (rewritten), `owner-*` (moved to `modules/listings`) | keep `search*`, `map`, `listing-detail`, `favorites`, `saved-searches`, `recently-viewed`, `images`, `report-listing`, `notifications`, `auth*`, `tenant-account` (→ `modules/identity`) |
| `src/cron/*`: `advisor-backfill`, `fomo-closeout`, `inquiry-expiry`, `lease-renewal`, `requirement-expiry`, `reserve-expiry` | keep `listing-lifecycle` (→ `listing-expiry`), `media-reconcile`, `notification-retry`, `notify-saved-searches`, `offer-expiry` (rewritten), `boost-expiry` (rewritten), `showing-reminder` (→ `viewing-reminder`). New: `order-expiry`, `subscription-cycle`, `badge-refresh`, `message-digest`, `stats-rollup`, `verification-expiry` |

## 5. `apps/api`

All 89 RPC entries in `src/rpc/http-map.ts` are reviewed. They fall into three groups:

- **Delete (broker and partner):** `get_broker_*`, `list_broker_*`, `upsert_broker_listing`, `set_broker_listing_status`, `delete_broker_listing`, `renew_broker_listing`, `clear_broker_deal`, `broker_*_video*`, `*_broker_slot*`, `*_broker_showing*`, `notify_overdue_showings`, `close_broker_deal_v2`, `resubmit_broker_deal`, `abandon_deal`, `raise_dispute`, `list_deal_payment_accounts_v2`, `get_deal_commission_preview_v2`, the agreement RPCs (`get_offer_agreement`, `save_agreement_draft`, `capture_signed_agreement`, `mark_agreement_*`, `register_agreement_photo`), `submit_broker_application`, `get_my_last_broker_application`, `*broker_notification*`, `request_broker_boost`, `update_partner_profile`.
- **Delete once the mobile compatibility window has passed (marketplace-app v1 still calls them):** `submit_offer`, `confirm_offer_draft`, `get_my_offers`, `respond_offer`, `withdraw_offer`, `get_offer_thread`, `get_offer_contact`, `report_fall_through`, `get_public_offer_counts`, `get_my_appointments`, `confirm_showing`, `cancel_showing`, `get_my_requirements`, `cancel_my_requirement`, `get_boost_options`, `request_boost`, `get_my_boost_requests`, `create_inquiry`, `create_find_me_request`, `owner_clear_deal`, `owner_list_offers`, `become_owner`. Until then they return the error `gone_upgrade_required` (HTTP 410) once the backing tables are archived.
- **Keep, then migrate to v2 contracts:** `list_cities`, `list_sub_cities`, `owner_*` listing and media RPCs (→ `/v1/listings/*`), avatar, notification prefs and notification RPCs, `register_push_token`, `report_listing`.

Plus `routes/internal` cron jobs (§4) and `realtime/authorize.ts` topics for requirements and verifications.

## 6. Database

See `data-model.md` §1 (archived tables) and §1 "SQL surface to drop".

## 7. Docs, scripts, CI

| Item | Fate |
|---|---|
| `docs/architecture/workflow.md` | replaced by `docs/architecture/marketplace.md` (Stage 2.6). The old file moves to `docs/archive/workflow-v1.md` |
| `docs/architecture/permission-matrix.md` | rewritten (Stage 1.6) |
| `docs/oct_15`, `oct_19`, `oct_21`, `oct_24` | kept as history, with a banner line at the top: "Superseded by docs/nov_30 (v2)" |
| `infra/scripts/verify-phase*.sh`, `check-transition-violations.sh`, `verify-workflow-backfill.sh` | removed after Stage 2. `verify-legacy-sweep.sh` gains the v2 retired terms (§8) |
| `.github/workflows/partner-ci.yml` | delete (1.2) |
| `CLAUDE.md` sections: role hierarchy, brokerage workflow, the "Mobile apps and the database" broker paragraphs | rewritten at the end of Stages 1, 2 and 5 |

## 8. Retired terms (`verify-legacy-sweep.sh`, Stage 2.5)

These must not appear in source code outside `archive_v1`, `docs/oct_*`, `docs/archive/`, `migrations_archive/` and the migration that drops them: `advisor`, `intake_agent`, `subcity_admin`, `city_admin`, `city_finance`, `local_broker`, `call center` / `call_center`, `requirement` (as a domain noun), `shortlist`, `follow_up`, `agreement_code`, `commission`, `payout`, `showing` (→ viewing), `executor`, `reservation`, `fomo`, `partner-app`, `find_me`, `inquiry`.

Documented exceptions: `call_center_phone` (if the public support phone keeps this column name; rename to `support_phone` preferred), and i18n keys during the transition release.
