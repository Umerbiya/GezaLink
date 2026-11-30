# Gezalink v2: copy-paste prompts, one per phase

Each block below is a complete prompt for Claude Code. Copy one block, paste it into a new session at the repo root, and let it run. Do the phases in order, unless `implementation_plan/README.md` says two stages can run in parallel (Stage 4 ∥ Stage 5).

Every prompt points to the **Standard rules** below, so they apply even though they are not repeated in each block. Progress shows up in `STATUS.md` automatically: the rules tell the agent to commit with a `Phase-Done:` trailer and run `pnpm v2:status`, and CI regenerates the file on every push.

---

## Standard rules (every phase prompt applies these)

1. **Read first:** `docs/nov_30/README.md`, `docs/nov_30/decisions.md`, `docs/nov_30/implementation_plan/README.md` (the ground rules), the stage file for this phase, and every `docs/nov_30/spec/*` file the phase names. Also read `CLAUDE.md`. For portal code, read the relevant guide in `node_modules/next/dist/docs/` first (Next 16).
2. **Check status:** read `docs/nov_30/STATUS.md`. If a phase this one depends on is not ✅, stop and tell me which one.
3. **Start marker:** before you write code, make an empty commit `chore(v2): start <ID>` with the trailer `Phase: <ID>`, then run `pnpm v2:status`.
4. **Layer order:** DB migration → `packages/core-sdk` contracts → `packages/api/src/modules/<m>` service + tests → `apps/api` routes + `pnpm generate:api` → portal web → portal admin → `marketplace-app` → i18n (en + am, new Amharic strings appended to `docs/nov_30/amharic_review.md`) → docs. Skip a layer only if the phase has nothing in it, and say so.
5. **Non-negotiables:** `assertCan` on every new service function, with one allow test and one deny test per matrix key. Status changes only through `transitions.ts` (the guard trigger in enforce mode). No bare `prisma` in request paths (`withUser`). Error codes are stable snake_case and are added to both apps' copy maps. Never edit generated files by hand.
6. **Production safety:** never run Prisma CLI against the root `.env` (it is production). Rehearse migrations on the dev replica with `DIRECT_URL` set inline. Never `git checkout`, `restore`, `reset` or `stash` a dirty tree. Copy files to the scratchpad before risky edits. Ask me before anything that touches production, the app stores or real users.
7. **Verify:** `pnpm type-check && pnpm lint && pnpm test`, then `pnpm generate:api && git diff --exit-code packages/api-client apps/api`. If `marketplace-app` changed: `cd marketplace-app && npx tsc --noEmit && npx eslint . && npm test`. Report failures honestly, with the output.
8. **Finish:** commit the work (conventional message naming the phase) with the trailer `Phase-Done: <ID>` as the last line of the message. If you could not finish, use `Phase-Blocked: <ID>` and explain why in the body. Run `pnpm v2:status` and commit the updated `docs/nov_30/STATUS.md`. Then give me a summary: what shipped, any deviations from the plan, what is still open, and the next phase.
9. **Deviations:** if the code contradicts the plan, follow the code's reality, record the deviation in the stage's `docs/nov_30/stage_<N>_status.md` (create it if missing), and tell me. Do not silently change the scope.

---

## Utility prompts

### Where are we? / do the next phase

```text
Read docs/nov_30/STATUS.md and docs/nov_30/prompt.md. Tell me the overall progress, any blocked phases and why (from the commit bodies), and the next phase to do. Then run that phase's prompt from prompt.md, applying the Standard rules.
```

### Re-sync the tracker

```text
Run `pnpm v2:status`. If any phase was implemented but never got a trailer, find the commit(s) that implemented it (git log + the phase's deliverables in the stage file), confirm the deliverables exist, and tell me. If I approve, add an empty commit `chore(v2): mark <IDs> done` with `Phase-Done: <IDs>` and regenerate STATUS.md.
```

---

## Stage 0: foundations

### S0.1 Clean working tree and freeze v1 feature work

```text
Implement phase S0.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.1. Apply the Standard rules in docs/nov_30/prompt.md.

Goal: a clean tree on a new integration branch `v2/main`, with nothing lost.
- Inventory `git status` and group the uncommitted changes by origin (Oct-21 public overhaul, Phase 4/5 work, the current chore branch, anything else). Show me the groups with file counts and a proposed action for each (commit / finish / park on a branch) BEFORE doing anything. Nothing is reset, checked out or deleted.
- After I approve: commit or park each group, get the current branch merged (ask me before merging to main), create `v2/main`, and write `docs/nov_30/stage_0_status.md` with the freeze note (v1 is bug-fix only from now on).
Done when: `git status` is clean on `v2/main` and CI is green.
Trailer: Phase-Done: S0.1
```

### S0.2 Feature flags 

```text
Implement phase S0.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.2. Apply the Standard rules in docs/nov_30/prompt.md.

Build the feature-flag system:
- Migration `feature_flags(key PK, enabled, audience jsonb, description, updated_by, updated_at)` with an audit trigger. Seed every flag listed in §S0.2 as disabled.
- `packages/api/src/modules/admin/flags.ts`: `isEnabled(key, actor?)` with a 30 s cache. Audience supports roles, profile_ids and a percent hash.
- Extend `GET /v1/config` to return `{ flags, min_supported_version, billing_enforce }`. Read it in marketplace-app at boot and on foreground. Add a portal `getFlags()` helper and a `<Flag>` server component.
- Tests: audience evaluation, cache, `/v1/config` snapshot.
Trailer: Phase-Done: S0.2
```

### S0.3 Module scaffold and contract pipeline

```text
Implement phase S0.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.3, decisions R6 and R7, and master_plan.md §4. Apply the Standard rules in docs/nov_30/prompt.md.

- Scaffold `packages/api/src/modules/{identity,listings,discovery,billing,engagement,notifications,admin}/` (service.ts, queries.ts, transitions.ts, actions.ts, index.ts, README.md stating ownership from master plan §4).
- Move permissions/authorize/actor/errors to `packages/api/src/core/`, keeping re-exports so nothing breaks.
- `packages/core-sdk/src/contracts/` with `defineEndpoint({ method, path, auth, input, output, errors })` (zod). Register contracts as Fastify routes in `apps/api/src/routes/v1/contracts.ts`; every handler runs through `withUser`.
- Extend `pnpm generate:api` to emit `packages/api-client/src/contracts.generated.ts` and OpenAPI entries. Add a stale-artefact test. It must pass `pnpm --filter @Gezalink/api-client type-check:rn`.
- Pilot: `GET /v1/locations/cities` and `/sub-cities` as contracts (keep the old RPC aliases), and call one from marketplace-app.
Trailer: Phase-Done: S0.3
```

### S0.4 Guardrails

```text
Implement phase S0.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.4. Apply the Standard rules in docs/nov_30/prompt.md.

- ESLint rule: importing the bare prisma client inside `packages/api/src/modules/**` is an error (except `*.db.test.ts`).
- Test: every export of `modules/*/actions.ts` and every contract handler reaches `assertCan`. Generalize `public-actions-permissions.test.ts`.
- Test helper `assertTransitionGuarded(table, from, to)` for guard-trigger tests.
Prove each guard catches a deliberately bad fixture, then remove the fixture.
Trailer: Phase-Done: S0.4
```

### S0.5 Gate scripts and environments

```text
Implement phase S0.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.5. Apply the Standard rules in docs/nov_30/prompt.md.

- `infra/scripts/verify-v2-stage.sh <N>`: runs the standard verification plus per-stage hook scripts (`infra/scripts/v2-gates/stage-<N>.sh`, empty placeholders for now).
- Document the dev-replica refresh (`build-dev-replica.sh`, with `DIRECT_URL` inline) and a staging target (portal + api + scheduler against the replica) in `docs/nov_30/stage_0_status.md`. Ask me before provisioning anything that costs money.
Trailer: Phase-Done: S0.5
```

### S0.6 Observability for the change

```text
Implement phase S0.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-0-foundations.md §S0.6. Apply the Standard rules in docs/nov_30/prompt.md.

- `apps/api`: log a sampled structured event `endpoint_called{route, app_version}` (read app_version from a header the mobile app sends; add that header to marketplace-app's api client).
- `infra/scripts/v1-endpoint-usage.sh`: counts per route per app version over the last N days. This drives the mobile compatibility window.
Trailer: Phase-Done: S0.6
```

### Stage 0 gate

```text
Run the Stage 0 exit gate in docs/nov_30/implementation_plan/stage-0-foundations.md. Check every box with evidence (command output or file paths). Run `infra/scripts/verify-v2-stage.sh 0`. Update docs/nov_30/stage_0_status.md. If every box passes, commit with the trailer `Gate-Passed: 0` and run `pnpm v2:status`. Otherwise list what fails and do not add the trailer.
```

---

## Stage 1: decommission

### S1.1 Hide removed surfaces behind flags

```text
Implement phase S1.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.1 and docs/nov_30/spec/removal-inventory.md §1–3. Apply the Standard rules in docs/nov_30/prompt.md.

- Portal admin: remove the "Delete" routes (inventory §2) from sidebar-nav and ROUTE_RULES. Direct hits return notFound().
- Portal public: hide find-me, guest offer, discounts and requests. Redirect /discounts → /listings?sort=price_reduced and /offer-confirm → /listings.
- marketplace-app: hide requests, appointments, discounts, find-me and inquiry entry points behind the flags.
- apps/scheduler: unschedule advisor-backfill, fomo-closeout, inquiry-expiry, lease-renewal, requirement-expiry and reserve-expiry (leave the code in place).
- Smoke test as each v1 role.
Do not delete code in this phase.
Trailer: Phase-Done: S1.1
```

### S1.2 Sunset partner-app

```text
Implement phase S1.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.2. Apply the Standard rules in docs/nov_30/prompt.md.

- Prepare the final partner-app build: a single "Gezalink Partner has moved" screen with store links (en + am). Prepare the EAS build command, but ASK ME before submitting to the stores.
- Draft the broker email/SMS (en + am) telling them to sign in to the main app with the same account. Do not send it.
- apps/api: the partner-only RPCs (inventory §5, "Delete (broker and partner)") return 410 `gone_upgrade_required`.
- After I confirm the final build shipped: delete `partner-app/`, `.github/workflows/partner-ci.yml` and the partner references in packages/api-client, then update the CLAUDE.md repo overview.
Trailer: Phase-Done: S1.2
```

### S1.3 Delete portal admin and public code

```text
Implement phase S1.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.3 and spec/removal-inventory.md §2–3. Apply the Standard rules in docs/nov_30/prompt.md.

- Delete the admin routes, components and lib files marked for deletion. Re-check each path still exists and has no surviving importers first.
- Update sidebar-nav and route-rules tests.
- Remove orphaned message keys from en.json/am.json (find keys with no reference, show me the list, then delete).
- `/admin` must still work with dashboard, listings, listing-reports, users, geography, settings, system-config, audit and notifications.
Trailer: Phase-Done: S1.3
```

### S1.4 Delete packages/api workflow code

```text
Implement phase S1.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.4 and spec/removal-inventory.md §4. Apply the Standard rules in docs/nov_30/prompt.md.

- Delete the domain/*, actions/*, root and public/* files listed in the inventory, the six removed cron files, their apps/api job registrations, and their tests.
- Rewire the kept modules that imported deleted code (notifications.ts, dashboard.ts, users.ts, listings.ts).
- marketplace-app: delete the hidden screens and libs ONLY if the S1.1 min-version bump is live in production (check with me).
- Grep proves no references remain.
Trailer: Phase-Done: S1.4
```

### S1.5 Reduce apps/api

```text
Implement phase S1.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.5 and spec/removal-inventory.md §5. Apply the Standard rules in docs/nov_30/prompt.md.

- Remove the deleted RPC entries from apps/api/src/rpc/http-map.ts, then run `pnpm generate:api`.
- Keep the "compatibility window" group mapped.
- Drop the staff-queue topics from realtime/authorize.ts.
- Update the apps/api tests.
Trailer: Phase-Done: S1.5
```

### S1.6 Roles in code

```text
Implement phase S1.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-1-decommission.md §S1.6 and docs/nov_30/spec/roles-and-permissions.md (all of it). Apply the Standard rules in docs/nov_30/prompt.md.

- Replace PERMISSION_MATRIX with the v2 matrix (spec §3). Add `toV2Role()` mapping the v1 enum at read time (decision R8).
- Rewrite route-rules.ts for spec §4. 2FA policy for admin, finance and moderator.
- Rewrite docs/architecture/permission-matrix.md and keep permissions-doc-parity.test.ts green.
- One allow test and one deny test per key.
Trailer: Phase-Done: S1.6
```

### Stage 1 gate

```text
Run the Stage 1 exit gate in docs/nov_30/implementation_plan/stage-1-decommission.md with evidence for every box. Run `infra/scripts/verify-v2-stage.sh 1`. Write docs/nov_30/stage_1_status.md and update the CLAUDE.md role-hierarchy section. If everything passes, commit with `Gate-Passed: 1` and run `pnpm v2:status`.
```

---

## Stage 2: data model reset and migration

### S2.1 Dependency analysis of the SQL surface

```text
Implement phase S2.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.1 and spec/data-model.md §1. Apply the Standard rules in docs/nov_30/prompt.md.

- Write `infra/scripts/v2-sql-dependencies.sh` that, for every archived table, lists the dependent views, policies, triggers, functions (pg_depend + body text search), grants and sequences. Run it against the dev replica (never production).
- Produce `docs/nov_30/sql_drop_list.md`: each object marked drop / rewrite / keep with a reason, plus the ordered DROP plan.
- Stop and ask me to review the list before the phase is marked done.
Trailer: Phase-Done: S2.1
```

### S2.2 Archive migration

```text
Implement phase S2.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.2 and spec/data-model.md §1. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration `<timestamp>_v2_archive`: schema archive_v1 (no grants to authenticated or anon; SELECT for archive_reader), copy every archived table (with *_v1 renames for clashes), the `_manifest` row counts, the DROP plan from sql_drop_list.md, and 'gone_upgrade_required' stubs for the compatibility RPCs.
- Rehearse on the dev replica only. Write `infra/scripts/verify-v2-migration.sh` (manifest = source counts). Restore-drill the replica from its dump to prove rollback.
- Do NOT run this against production. That happens in S2.6.
Trailer: Phase-Done: S2.2
```

### S2.3 Core schema and data transform

```text
Implement phase S2.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.3, spec/data-model.md §1, §2 and §4, and decisions R8 and D16. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration `<timestamp>_v2_core_identity_listings`: the new enums, profile and listing column changes, agency_profiles, verifications, listing_price_history. Use the enum-swap pattern in one transaction per table.
- `infra/scripts/v2-migrate-data.sql` implementing the row mapping in §4 exactly. Extend verify-v2-migration.sh with a before/after count for each mapping row, failing on any unmapped profile or listing.
- Move the auth projection to profiles.status + role (claims, deny-list, middleware). Remove `toV2Role()`.
- Seed the listing and verification transitions with the guard in enforce mode.
- Rehearse on the replica. Show me the verify output.
Trailer: Phase-Done: S2.3
```

### S2.4 Rewrite the kept SQL and reads

```text
Implement phase S2.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.4. Apply the Standard rules in docs/nov_30/prompt.md.

- listing_is_discoverable() / listing_accepts_offers() for the v2 statuses, keeping listing-visibility.ts and its db parity test in sync.
- mobile_listings: add trust_badges, listing_badges, agency_slug and agency_name (keep deal_* until the compatibility window ends).
- Search and map queries: drop the tier/boost logic and order by ranked_at.
Trailer: Phase-Done: S2.4
```

### S2.5 New baseline and sweeps

```text
Implement phase S2.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.5 and spec/removal-inventory.md §7–8. Apply the Standard rules in docs/nov_30/prompt.md.

- Re-extract the live SQL from the replica, generate the new baseline (generate-baseline.sh), and move the pre-v2 migrations to migrations_archive/. Confirm a fresh DB builds from roles.sql + migrate deploy in portal-ci.yml and api-ci.yml.
- Add the v2 retired terms to verify-legacy-sweep.sh. Delete verify-phase*.sh, check-transition-violations.sh and verify-workflow-backfill.sh.
Trailer: Phase-Done: S2.5
```

### S2.6 Production cut-over and docs

```text
Implement phase S2.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-2-data-model.md §S2.6. Apply the Standard rules in docs/nov_30/prompt.md.

THIS TOUCHES PRODUCTION. Write the exact runbook first (pg_dump → migrate deploy → verify-v2-migration.sh → re-extract) and WAIT for my go-ahead before each production step.
- After cut-over: draft the staff and broker notifications (don't send without my OK).
- Write docs/architecture/marketplace.md (the new canonical domain doc). Move workflow.md to docs/archive/workflow-v1.md. Update CLAUDE.md (domain, the status-door list, the mobile/database section).
Trailer: Phase-Done: S2.6
```

### Stage 2 gate

```text
Run the Stage 2 exit gate in docs/nov_30/implementation_plan/stage-2-data-model.md with evidence (the production verify output, the CI fresh-DB run, the legacy sweep, the before/after discoverable-set diff). Write docs/nov_30/stage_2_status.md. If everything passes, commit with `Gate-Passed: 2` and run `pnpm v2:status`.
```

---

## Stage 3: listings core

### S3.1 Listings module: lifecycle service

```text
Implement phase S3.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.1 and docs/nov_30/spec/listing-lifecycle.md §1. Apply the Standard rules in docs/nov_30/prompt.md.

- modules/listings/transitions.ts: every door in the transition table, with the side effects listed.
- Entitlement seam: submitListing calls billing.consumeListingSlot(tx, listing), stubbed to mint a grant slot (Stage 4 replaces it).
- listing_revisions for material edits. listing_price_history on every price change.
- Contracts: POST/PATCH /v1/listings, the action endpoints, GET /v1/me/listings, and the media endpoints (keep the owner_* RPC aliases).
- Tests: allow + deny for every transition, guard enforcement, revisions, price history.
Trailer: Phase-Done: S3.1
```

### S3.2 Automated checks

```text
Implement phase S3.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.2 and spec/listing-lifecycle.md §2. Apply the Standard rules in docs/nov_30/prompt.md.

- modules/listings/checks/: one file per check (required-fields, text-policy, duplicate-photos, duplicate-listing, price-sanity, image-quality). Results go to listing_moderation_checks.
- pHash computed on upload through the apps/api job queue (listing_media.phash).
- Banned-word lists (en + am) in system_configuration.
- Auto-publish eligibility and the spot-check sampler (spot_check_rate).
- Tests: a fixture per check and the eligibility truth table.
Trailer: Phase-Done: S3.2
```

### S3.3 Moderation queue (admin)

```text
Implement phase S3.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.3, spec/listing-lifecycle.md §1–2 and decision R9. Apply the Standard rules in docs/nov_30/prompt.md.

- /admin/moderation/listings (tabs Pending / Spot-check / Rejected / Removed) and a detail view with duplicate-photo comparison, check details, lister history and the actions Approve, Reject (reason codes), Remove and Suspend.
- /admin/moderation/reports re-skinned from listing-reports.
- Notification templates listing.approved / rejected / removed (en + am, professional copy rules in spec/engagement.md §5).
Trailer: Phase-Done: S3.3
```

### S3.4 Verification and badges

```text
Implement phase S3.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.4, spec/listing-lifecycle.md §3, spec/roles-and-permissions.md §5 and decision D17 (badges). Apply the Standard rules in docs/nov_30/prompt.md.

- modules/identity/verification.ts (submit / review / revoke / expiry). Phone verification is recorded automatically on OTP success.
- Private-bucket uploads under verifications/; storageObjectExists is checked fail-closed before review.
- /admin/verifications queue for moderators.
- modules/identity/badges.ts plus the profile_badges view: trust badges are DERIVED from approved verifications (never a stored flag), status badges come from subscriptions and boosts, and phone_verified is shown on the profile only.
- TrustBadge / StatusBadge components (web + mobile), visually distinct; "verified" wording only on trust badges.
- badge-refresh and verification-expiry crons.
- Tests: a schema scan that fails on any is_verified-style column, and revoke → badge gone in the same transaction.
Trailer: Phase-Done: S3.4
```

### S3.5 Lister experience: web

```text
Implement phase S3.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.5 and spec/listing-lifecycle.md §4. Apply the Standard rules in docs/nov_30/prompt.md. Read node_modules/next/dist/docs first.

- (member)/dashboard (overview, My listings table with bulk actions). /owner redirects to it.
- The 7-step listing wizard with autosaved drafts and live check results on the review step.
- The "Become an agency" flow.
- /agencies/[slug] and /users/[id] public pages with badges and JSON-LD.
- Marketplace design tokens only. en + am strings.
Trailer: Phase-Done: S3.5
```

### S3.6 Lister experience: mobile

```text
Implement phase S3.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.6. Apply the Standard rules in docs/nov_30/prompt.md. Read marketplace-app/CLAUDE.md first.

- marketplace-app: a "My listings" area under Account, the same 7-step wizard (shared contract validation), status actions, verification submit screens with camera capture, and the phone-verification gate (reuse (auth)/verify-otp).
- Run the app's tsc, eslint and jest.
Trailer: Phase-Done: S3.6
```

### Stage 3 gate

```text
Run the Stage 3 exit gate in docs/nov_30/implementation_plan/stage-3-listings-core.md on staging, with evidence (the end-to-end flow, auto-publish, the badge round trip on web and mobile). Turn the Stage 3 flags on in production only with my approval. Write docs/nov_30/stage_3_status.md. If everything passes, commit with `Gate-Passed: 3` and run `pnpm v2:status`.
```

---

## Stage 4: monetization

### S4.1 Catalog and plans

```text
Implement phase S4.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.1 and docs/nov_30/spec/monetization.md §1 and §5. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: catalog_products, catalog_prices (versioned by effective_from, never updated in place), plans, company_bank_accounts (migrate rows from archive_v1 boost_bank_accounts and company_payment_accounts, deduplicated).
- modules/billing/catalog.ts (getPriceSheet, quote with VAT).
- Admin pages /admin/catalog (price matrix editor), /admin/plans and /admin/bank-accounts.
- Seed products with TBD prices and is_active=false (Q1).
- Tests: versioning and quote arithmetic.
Trailer: Phase-Done: S4.1
```

### S4.2 Orders, payments and receipts

```text
Implement phase S4.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.2 and spec/monetization.md §2. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: orders, order_items, payments, payment_receipts. Order transitions (enforce). A CHECK/trigger so Finance cannot confirm their own order. Append-only grants.
- modules/billing/orders.ts: checkout, submitReceipt, cancel, confirm, reject, refund, and an idempotent fulfilOrder.
- The PaymentProvider interface plus ManualBankProvider. The GZ-XXXXXX reference generator. Receipt upload to the private receipts/ prefix with sha256 dedupe.
- order-expiry cron with the T-24h reminder. Contracts for /v1/orders.
- Tests: the state machine, two concurrent confirms grant once, the duplicate-receipt flag, own-order confirmation denied.
Trailer: Phase-Done: S4.2
```

### S4.3 Entitlements

```text
Implement phase S4.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.3 and spec/monetization.md §3. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: entitlements and entitlement_ledger.
- modules/billing/entitlements.ts: grant, consumeListingSlot (REPLACES the S3.1 stub), consumeBoost, release, expireDue. FIFO by valid_until, then source priority.
- The billing_enforce=false path mints grant slots.
- Grant UI on the admin user detail page.
- Tests: priority, category match, no double consumption under concurrency, credit on rejection. Re-run the listings flow with enforce on and off.
Trailer: Phase-Done: S4.3
```

### S4.4 Posting fee in the listing flow

```text
Implement phase S4.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.4 and spec/listing-lifecycle.md §1. Apply the Standard rules in docs/nov_30/prompt.md.

- submitListing → pending_payment + order when no slot is available and billing_enforce is on. onOrderConfirmed → pending_review.
- Wizard step 7 "Review & publish" shows quota / credit / duration + price, then checkout (web + mobile), including the payment-instructions screen with the copyable reference and the bank accounts, plus receipt upload.
- Renewal consumes a new slot. Expiry reminders at T-7 and T-1.
Trailer: Phase-Done: S4.4
```

### S4.5 Boosts and ranking

```text
Implement phase S4.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.5, spec/monetization.md §4 and decisions R1 and R2. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: listing_boosts.
- modules/billing/boosts.ts: apply (Premium / Featured / Refresh), Featured per-city inventory scheduling, the Refresh 24 h limit, cancel → credit when 3+ days remain.
- modules/discovery/ranking.ts: a filter-matched Premium strip with seeded hourly rotation, a per-page cap and a "Premium" label, deduplicated from organic results. Featured on the homepage and city pages. Recommended = ranked_at + quality. Newest = published_at.
- Rewrite the boost-expiry cron. "Boost this listing" sheet on web and mobile. Status-style badges on cards.
- Tests: rotation fairness, filter correctness, pagination stability, Featured queueing.
Trailer: Phase-Done: S4.5
```

### S4.6 Subscriptions

```text
Implement phase S4.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.6 and spec/monetization.md §5. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: subscriptions (partial unique for one active per user).
- modules/billing/subscriptions.ts: subscribe, renewal orders (T-7, T-1), the subscription-cycle cron (monthly credits, period roll, past_due → grace → lapsed, pausing overflow listings newest-ranked first), upgrade with a pro-rata credit, downgrade at period end, cancel at period end.
- Quota-backed listing expiry follows the period. The member badge is derived from an active (not past_due) subscription.
- Public Pricing page and dashboard "My plan" (usage bars, credits, renewal, invoices).
- Tests: a clock-shifted lifecycle simulation.
Trailer: Phase-Done: S4.6
```

### S4.7 Invoices and finance console

```text
Implement phase S4.7 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-4-monetization.md §S4.7 and spec/monetization.md §2 and §8. Apply the Standard rules in docs/nov_30/prompt.md. Check decisions.md Q2 (VAT/TIN) and use its default if it is still open.

- Migration: invoices (a gapless yearly number assigned inside the fulfil transaction).
- Server-side PDF (en + am) in the private bucket, presigned to the owner and to Finance.
- /admin/payments (queue + detail with receipt zoom, duplicate warning, SLA age), /admin/orders, /admin/invoices, /admin/revenue (CSV).
- Write the runbook docs/ops/payments.md.
Trailer: Phase-Done: S4.7
```

### Stage 4 gate

```text
Run the Stage 4 exit gate in docs/nov_30/implementation_plan/stage-4-monetization.md on staging with enforce ON, with evidence for every box (fee flow, reject/resubmit, expiry, all three boosts, the subscription simulation, the double-confirm test, invoice numbering and PDFs). Production flags stay OFF. Write docs/nov_30/stage_4_status.md. If everything passes, commit with `Gate-Passed: 4` and run `pnpm v2:status`.
```

---

## Stage 5: engagement

### S5.1 Messaging core

```text
Implement phase S5.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.1, docs/nov_30/spec/engagement.md §1 and decision R10. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: conversations, conversation_participants, messages, user_blocks, a notify trigger (topics conversation:<id>, inbox:<profile>) and RLS for participants only.
- modules/engagement/conversations.ts: open (idempotent per listing+seeker), send, edit/delete within 5 min, markRead, archive, mute, block/unblock, report.
- Redis rate limits. Phone/payment safety hint. Private-bucket image attachments.
- realtime/authorize.ts participant checks. Presence-aware debounced push. The message-digest cron.
- Contracts for /v1/conversations.
- Tests: non-participant denied (RLS and service), block, rate limits, closed listing behaviour.
Trailer: Phase-Done: S5.1
```

### S5.2 Offers

```text
Implement phase S5.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.2, spec/engagement.md §2 and decision D12. Apply the Standard rules in docs/nov_30/prompt.md. Check decisions.md Q6 and Q7 and use the defaults if they are still open.

- Migration: v2 offers and offer_events (partial unique for one open offer per seeker per listing), transitions in enforce mode.
- modules/engagement/offers.ts: submit, counter (cap from config), accept (listing → under_offer and rivals declined in ONE transaction), decline, withdraw, rescind via reopenListing. Each step posts an offer card message.
- Rewrite the offer-expiry cron.
- UI: composer (rent / sale fields), role-aware card, My offers, Offers received (web + mobile).
- Remove the v1 offer RPCs only after the mobile compatibility window. Check v1-endpoint-usage.sh and ask me.
- Tests: atomic accept, counter cap, amount band, under_offer block, rescind.
Trailer: Phase-Done: S5.2
```

### S5.3 Viewings

```text
Implement phase S5.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.3 and spec/engagement.md §3. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: viewings, transitions in enforce mode.
- modules/engagement/viewings.ts: request (1–3 slots), confirm, decline, reschedule, cancel, complete, no_show, each posting a viewing card.
- Exact location revealed only after confirmation. viewing-reminder cron (replaces showing-reminder). .ics endpoint.
- UI: slot picker, card, (member)/viewings replacing appointments, lister list (web + mobile).
Trailer: Phase-Done: S5.3
```

### S5.4 Contact reveal and lister analytics

```text
Implement phase S5.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.4 and spec/engagement.md §4 and §6. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: contact_reveals, listing_events (partitioned by month), listing_daily_stats.
- revealPhone (signed in + phone verified + daily limit, logged), with Call / WhatsApp (bilingual prefill) / Copy.
- Event capture plus the hourly stats-rollup cron. Dashboard analytics (basic for everyone, trends and benchmark for analytics plans).
- badge-refresh now computes "Responds quickly".
Trailer: Phase-Done: S5.4
```

### S5.5 Notifications rework

```text
Implement phase S5.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.5 and spec/engagement.md §5. Apply the Standard rules in docs/nov_30/prompt.md.

- Migration: notification_templates and notification_preferences.
- notifications.send(key, recipient, vars) with per-key zod variable schemas. Seed every template from Stages 3–5 in en + am following the copy rules (no exclamation marks or emoji, fact first then action, always name the listing, deep link).
- Preference centre on web and mobile, with billing and security locked on. Delete notify-offer.ts and notify-showing.ts.
- Append every Amharic string to docs/nov_30/amharic_review.md.
Trailer: Phase-Done: S5.5
```

### S5.6 Inbox UX: web and mobile

```text
Implement phase S5.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-5-engagement.md §S5.6 and spec/engagement.md §1 "Professional UX requirements". Apply the Standard rules in docs/nov_30/prompt.md.

- Web: (member)/inbox, two-pane on desktop and stacked on mobile widths, unread badge, quick replies, starter prompts, day separators, retry on failure.
- Mobile: an Inbox tab, a keyboard-safe composer, camera and image picker, push deep links to the thread, an offline outgoing queue.
- Listing detail CTAs: Message / Make an offer / Request a viewing / Show phone, with sign-in and phone-verification gating.
Trailer: Phase-Done: S5.6
```

### Stage 5 gate

```text
Run the Stage 5 exit gate in docs/nov_30/implementation_plan/stage-5-engagement.md on staging with two devices (web + mobile), with evidence for every box. Confirm the v1 offer, showing and inquiry RPCs are gone (410 stubs remain). Turn the Stage 5 flags on in production only with my approval. Write docs/nov_30/stage_5_status.md. If everything passes, commit with `Gate-Passed: 5` and run `pnpm v2:status`.
```

---

## Stage 6: admin console and product polish

### S6.1 Admin console shell and dashboard

```text
Implement phase S6.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.1 and spec/roles-and-permissions.md §4. Apply the Standard rules in docs/nov_30/prompt.md.

- The new admin information architecture and navigation per role.
- Role-aware dashboard tiles (queue depths and SLA breaches, revenue, new listings and users, active boosts and subscriptions, the draft → paid → live funnel).
- /admin/flags UI (audited), replacing the temporary SQL.
- /admin/settings: a grouped system_configuration editor with validation and version history.
Trailer: Phase-Done: S6.1
```

### S6.2 Users and staff

```text
Implement phase S6.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.2. Apply the Standard rules in docs/nov_30/prompt.md.

- /admin/users: search, filters, and a detail page (verifications, listings, orders, subscriptions, entitlements with grant, reports, suspend/reinstate with notification, audit trail).
- /admin/staff (admin only): invite by email, assign a role, revoke through the deny-list immediately, 2FA enforced.
- Write the runbook docs/ops/moderation.md.
Trailer: Phase-Done: S6.2
```

### S6.3 Public web UX pass

```text
Implement phase S6.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.3. Apply the Standard rules in docs/nov_30/prompt.md. Read node_modules/next/dist/docs first.

Polish the public web into a professional listing site: home (search hero, Featured, city tiles, recently reduced, "what the badges mean"), results (Premium strip, consistent card, sticky filters, map toggle, saved-search alerts), listing detail (gallery, facts, lister card with badges, sticky CTA bar, similar listings), Pricing, /agencies directory, help and safety pages, updated terms and privacy. Accessibility pass. Update the lighthouse.yml budgets. Check the layout at 320 px and in dark mode.
Trailer: Phase-Done: S6.3
```

### S6.4 Mobile UX pass

```text
Implement phase S6.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.4. Apply the Standard rules in docs/nov_30/prompt.md. Read marketplace-app/CLAUDE.md first.

- Tabs: Home · Search · Inbox · Favorites · Account.
- Onboarding: "I'm looking" / "I'm listing" / "I'm an agency".
- Rewrite and test lib/deep-link.ts for every notification template.
- Write the web ↔ mobile parity checklist into docs/nov_30/stage_6_status.md and close every gap.
Trailer: Phase-Done: S6.4
```

### S6.5 i18n and copy

```text
Implement phase S6.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.5. Apply the Standard rules in docs/nov_30/prompt.md.

- en/am key parity to 100% (portal and marketplace-app).
- A copy lint: no exclamation marks or emoji in notifications.*, and "verified" (and its Amharic equivalent) only under badges.trust.*.
- Consolidate docs/nov_30/amharic_review.md for the native-speaker sign-off.
Trailer: Phase-Done: S6.5
```

### S6.6 SEO

```text
Implement phase S6.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.6. Apply the Standard rules in docs/nov_30/prompt.md.

City × purpose × type landing pages with Featured slots, a sitemap (listings, agencies, landing pages), listing JSON-LD, canonicals, and closed-listing handling (30 days with "No longer available" and similar listings, then 410).
Trailer: Phase-Done: S6.6
```

### Stage 6 gate

```text
Run the Stage 6 exit gate in docs/nov_30/implementation_plan/stage-6-admin-and-experience.md with evidence (each staff role completes its runbook without SQL, i18n parity, Lighthouse, accessibility, the parity checklist). Write docs/nov_30/stage_6_status.md. If everything passes, commit with `Gate-Passed: 6` and run `pnpm v2:status`.
```

---

## Stage 7: hardening and launch

### S7.1 Security review

```text
Implement phase S7.1 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.1. Apply the Standard rules in docs/nov_30/prompt.md.

- Matrix coverage report.
- IDOR sweep of every :id endpoint with a second user's token (conversations, orders, invoices, verifications, receipts, viewings, offers).
- Confirm the private prefixes are presign-only and update the storage-routing test.
- Money concurrency tests. Confirm the financial tables have no UPDATE/DELETE grants.
- Rate-limit review. Dependency, secrets and CSP audit.
Write the findings to docs/nov_30/security_review.md, fix them, and list anything you accepted rather than fixed.
Trailer: Phase-Done: S7.1
```

### S7.2 Performance and reliability

```text
Implement phase S7.2 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.2. Apply the Standard rules in docs/nov_30/prompt.md.

k6 load tests on staging (search with the Premium strip, listing detail, 2,000 SSE connections, message send) against the targets (p95 search < 400 ms, p95 send < 250 ms). EXPLAIN-driven index fixes. listing_events partition maintenance. Restore drill. Cron health alerts. Record the results in docs/nov_30/stage_7_status.md.
Trailer: Phase-Done: S7.2
```

### S7.3 Remove compatibility shims

```text
Implement phase S7.3 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.3. Apply the Standard rules in docs/nov_30/prompt.md.

First prove from v1-endpoint-usage.sh that no v1 endpoint was called in the last 14 days and that min_supported_version covers v2. Then delete the 410 stubs, the leftover http-map entries, the old generator path if it is empty, and the deal_* columns on mobile_listings. Run the final legacy sweep.
Trailer: Phase-Done: S7.3
```

### S7.4 Store releases and communication

```text
Implement phase S7.4 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.4. Apply the Standard rules in docs/nov_30/prompt.md.

Prepare the marketplace-app store listing text (en + am), the screenshot list, the release notes and the EAS build commands. Draft the user announcement (what's new, free-window end date, pricing, verification) and the help-centre and safety pages. ASK ME before submitting builds, raising min_supported_version, or sending anything to users.
Trailer: Phase-Done: S7.4
```

### S7.5 Switch on monetization

```text
Implement phase S7.5 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.5 and decision D19. Apply the Standard rules in docs/nov_30/prompt.md.

First check the preconditions (Q1 prices and Q2 VAT answered in decisions.md, bank accounts live, Finance trained, at least 2 Finance and 2 Moderator accounts) and report them. Then walk me through the switch-on sequence one step at a time, WAITING for my go-ahead before each production flag change. Afterwards, set up the daily monitoring query (queue SLA, draft → paid conversion, abandoned orders).
Trailer: Phase-Done: S7.5
```

### S7.6 Close-out

```text
Implement phase S7.6 of the Gezalink v2 plan: docs/nov_30/implementation_plan/stage-7-launch.md §S7.6. Apply the Standard rules in docs/nov_30/prompt.md.

Rewrite CLAUDE.md for v2 (repo overview, roles, domain, mobile, env vars; no partner-app or workflow). Update marketplace-app/CLAUDE.md. Add a v2 summary to docs/nov_30/README.md, write the roadmap handoff (Chapa/Telebirr, team seats, coupons, a third language) and update the memory index.
Trailer: Phase-Done: S7.6
```

### Stage 7 gate (launch)

```text
Run the launch gate in docs/nov_30/implementation_plan/stage-7-launch.md with evidence (security findings closed or accepted, load targets met, no v1 calls in 7 days, billing on and the first 50 payments confirmed within SLA). Write the final docs/nov_30/stage_7_status.md. If everything passes, commit with `Gate-Passed: 7` and run `pnpm v2:status`.
```
