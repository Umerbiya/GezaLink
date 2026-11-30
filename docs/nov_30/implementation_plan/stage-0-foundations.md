# Stage 0: foundations

Goal: a clean, safe base where v2 work can land without colliding with half-finished v1 work, plus the shared machinery every later stage uses.

## S0.1 Clean working tree and freeze v1 feature work

- Inventory `git status` (Oct-21 public overhaul, Phase 4/5 work and the `chore/phase-5-*` branch). For each group, decide whether to commit, finish or drop it. **Nothing is reset or checked out.** Anything being dropped is first copied to `docs/archive/wip-2026-11/` or to a branch.
- Merge the current branch to `main`. Create the long-lived integration branch `v2/main`. Phases branch from it as `v2/s<stage>.<phase>-<slug>`.
- Announce the freeze: no new v1 workflow features. Bug fixes only, on `main`, forward-ported.

Exit: `git status` clean on `v2/main`. CI green.

## S0.2 Feature flags

- Migration: `feature_flags(key text PK, enabled bool, audience jsonb, description, updated_by, updated_at)`, with an audit trigger.
- `packages/api/src/modules/admin/flags.ts`: `isEnabled(key, actor?)` with a 30 s in-process cache. `audience` supports `{ roles: [...] }`, `{ profile_ids: [...] }` and a `{ percent: n }` hash of the profile id.
- `GET /v1/config` (exists) returns `{ flags: {...}, min_supported_version, billing_enforce }` to the mobile app. `marketplace-app/src/config` reads it at boot and on foreground.
- Portal: `getFlags()` server helper, plus a `<Flag name>` server component wrapper.
- Seed flags (all `false`): `v2_admin_console`, `v2_listing_wizard`, `v2_moderation`, `v2_verification`, `v2_billing`, `v2_boosts`, `v2_subscriptions`, `v2_messaging`, `v2_offers`, `v2_viewings`, `v2_phone_reveal`, `v1_partner_sunset_notice`.

Tests: flag evaluation by audience; `/v1/config` shape snapshot.

## S0.3 Module scaffold and contract pipeline (R6, R7)

- Create `packages/api/src/modules/{identity,listings,discovery,billing,engagement,notifications,admin}/` with `service.ts`, `queries.ts`, `transitions.ts`, `actions.ts`, `index.ts` and a README describing ownership (master plan §4).
- Move `permissions.ts`, `authorize.ts`, `actor.ts` and `errors.ts` to `packages/api/src/core/`, keeping re-exports so nothing breaks yet.
- `packages/core-sdk/src/contracts/`: zod schemas with `defineEndpoint({ method, path, auth, input, output, errors })`.
- `apps/api/src/routes/v1/contracts.ts`: registers every `defineEndpoint` as a Fastify route. Each handler is `withUser(identity, tx => service.fn(tx, actor, input))`.
- Extend `pnpm generate:api` so it also emits `packages/api-client/src/contracts.generated.ts` and the OpenAPI entries from the contracts. A stale-artefact test covers this new file too. The client must still type-check under `type-check:rn`.
- Pilot: port `list_cities` / `list_sub_cities` to a contract endpoint (`GET /v1/locations/cities`, `…/sub-cities`). Keep the RPC alias.

## S0.4 Guardrails

- ESLint `no-restricted-imports` / a custom rule: in `packages/api/src/modules/**`, importing `@Gezalink/database` (the bare prisma client) is an error, except in `*.db.test.ts`.
- Test: every exported function in `modules/*/actions.ts` and every contract handler reaches `assertCan` (generalize `public-actions-permissions.test.ts`).
- Test helper: `assertTransitionGuarded(table, fromStatus, toStatus)` for the guard-trigger tests.

## S0.5 Gate scripts and environments

- `infra/scripts/verify-v2-stage.sh <N>`: runs the standard verification, then the per-stage checks (an extension point that later stages fill in).
- The dev replica refreshed from production (`build-dev-replica.sh`), with `DIRECT_URL` set inline (never the root `.env`).
- Staging deploy target (portal + api + scheduler) against the replica, so mobile preview builds can point at it.

## S0.6 Observability for the change

- Structured log event `endpoint_called{route, app_version}` in `apps/api` (sampled), so we can see which v1 RPCs shipped mobile builds still call. This is the data behind the compatibility window.
- Dashboard query or script: `infra/scripts/v1-endpoint-usage.sh` (counts per route per app version over 7 days).

## Stage 0 exit gate

- [ ] Clean tree, `v2/main` exists, CI green.
- [ ] Flags readable from portal, api and mobile. Admin can toggle them (temporary SQL until S6.1).
- [ ] One contract endpoint round-trips through api-client in marketplace-app.
- [ ] Lint and authz scans active on `modules/**`.
- [ ] v1 endpoint usage is being recorded.
