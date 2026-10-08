> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Advisor Role — Implementation Plan

**Date:** 2026-09-23
**Origin:** follow-up to `doc/crm_domain_architecture_third_order_review_sep23.md` §9/§12 (`Lead.owning_advisor_id`, advisor continuity, Phase 3 — not started). This plan supersedes that document's assumption that "Advisor" stays a capability of `call_center_agent` — it specifies splitting Advisor into its own first-class role instead.
**Scope decision (from the requesting conversation):** Advisor becomes a **new, distinct `UserRole`** — not a relabeled `call_center_agent` — **subcity-scoped** (one `SubCity` per advisor, mirroring `SubCityAdminProfile`), **created and managed by both `city_admin` (city-wide) and `subcity_admin` (own subcity only)**. This is the first role `subcity_admin` will be permitted to provision — today `CREATABLE_ROLES` only has `super_admin`/`city_admin` as keys (`packages/api/src/users.ts:32`).

No code has been changed to produce this document.

---

## 1. Why a new role, not a relabeled `call_center_agent`

Today "Advisor" is not a role — it's a job `call_center_agent` does, expressed as `Offer.assigned_advisor_id` (`packages/database/prisma/schema.prisma:1646`), auto-populated by the SQL RPC `resolve_offer_advisor(p_listing_id)` (`marketplace-app/db/2026-08-02-offer-advisor.sql:39`, most recently touched by `2026-09-23-offer-advisor-assignment.sql`). The third-order review's own §9 already names two conceptually separate jobs sharing one `UserRole` value:

- **Call Center Agent** — intake/qualification (`qualifyLead`, `convertContactAttemptToLead` in `packages/api/src/contact-attempts.ts`), scoped to **N cities** via `CallCenterAssignment` (`schema.prisma:827`, many-to-many).
- **Advisor** — offer-negotiation owner (`getAdvisorOfferQueue` in `packages/api/src/offers.ts:244`), currently resolved from the *same* `call_center_agent` pool, city-scoped the same loose way.

Splitting them into two roles is justified by the requested change itself: Advisor needs **subcity** scoping (one `SubCity`, like `SubCityAdminProfile.assigned_sub_city_id`) and **subcity_admin-level management**, neither of which make sense for `call_center_agent`, which stays **city**-scoped and **city_admin-managed only** (per `role-assignment.ts:80-88`, `users.ts:34`, unchanged by this plan). Bolting subcity scoping onto `call_center_agent` would require a second, parallel meaning of "scope" on the same role and break the existing N-city call-center-agent model. A new role keeps both models simple.

---

## 2. Current state (verified this pass)

| Concern | Current mechanism | File |
|---|---|---|
| Advisor pool | `role = 'call_center_agent'`, optionally in `CallCenterAssignment` | `resolve_offer_advisor` SQL, `schema.prisma:827` |
| Advisor scope | City (via `CallCenterAssignment`, N cities per agent), falls back to *any* active agent if none scoped to the listing's city | `2026-08-02-offer-advisor.sql:44-66` |
| Advisor assignment trigger | `submit_offer` (tenant-initiated) and, as of `963a1f4`, `submit_offer_on_behalf` (call-center-initiated) both call `resolve_offer_advisor` | `2026-09-23-offer-advisor-assignment.sql` |
| Advisor queue read | `getAdvisorOfferQueue()` — `actor.role in ['super_admin', 'call_center_agent']`, self-scoped by `assigned_advisor_id = actor.id` (or unfiltered for `super_admin`) | `packages/api/src/offers.ts:244-268` |
| Advisor management (create/block) | None dedicated — `call_center_agent` is created via `createUser` (`users.ts:331`, `city_admin`-only) and blocked via `role-assignment.ts` (`BLOCKABLE_ROLES` includes `call_center_agent`, no per-role profile, Profile mirror only) | `users.ts`, `role-assignment.ts:28-34,80-88,148` |
| Sidebar / RBAC surface | `/admin/call-center*` gated `['super_admin', 'call_center_agent']`, no separate advisor screen | `Sidebar.tsx:75-80`, `middleware.ts:67` |

The nearest structural precedent for a subcity-scoped, admin-managed staff role is `SubCityAdminProfile` itself (`schema.prisma:928`) and `LocalBrokerProfile`'s `primary_sub_city` scoping — both already drive the `city_admin`-manages-subcity-scoped-staff pattern this plan extends one level down.

---

## 3. Domain model changes

### 3.1 New `UserRole` value

```prisma
enum UserRole {
  super_admin
  city_admin
  city_finance
  subcity_admin
  call_center_agent
  advisor          // NEW — offer-negotiation owner, subcity-scoped
  local_broker
  tenant
  direct_owner
}
```

Additive enum value — no migration risk to existing rows (mirrors the third-order review's own guidance for `LeadSource.find_me`, §12 of that document).

### 3.2 New `AdvisorProfile` model

Mirrors `SubCityAdminProfile`'s shape (`schema.prisma:928-966`) minus the fields that don't apply (no `subcity_phone_number` routing, no bank fields — advisors don't touch commission payouts):

```prisma
model AdvisorProfile {
  id      String  @id @db.Uuid
  profile Profile @relation(fields: [id], references: [id], onDelete: Cascade, map: "fk_advisor_profile_id")

  assigned_sub_city_id String  @db.Uuid
  assigned_sub_city    SubCity @relation(fields: [assigned_sub_city_id], references: [id])

  is_active Boolean @default(true)

  // Same block/revoke shape as every other BLOCKABLE_ROLES per-role profile
  // (role-assignment.ts's setAssignment() writes these fields uniformly).
  assignment_status AssignmentStatus @default(active)
  blocked_by_id     String?          @db.Uuid
  blocked_at        DateTime?        @db.Timestamptz(6)
  block_reason      String?          @db.Text

  created_at DateTime @default(now()) @db.Timestamptz(6)
  updated_at DateTime @default(now()) @db.Timestamptz(6)

  offers_advised Offer[] @relation("AdvisorOffers")

  @@index([assigned_sub_city_id])
  @@map("advisor_profiles")
  @@schema("public")
}
```

Add `advisor_profiles AdvisorProfile[]` (or single via id relation, matching `SubCity.subcity_admins`) to `SubCity` (`schema.prisma:897-925`), and `advisor AdvisorProfile?` to `Profile` alongside `subcity_admin` (`schema.prisma:752`).

`Offer.assigned_advisor_id`'s FK target stays `Profile` (`schema.prisma:1652`, `onDelete: SetNull`) — it already points at the base `Profile` table, not `CallCenterAssignment`, so **no FK change is needed there**; only the *candidate pool* the resolver draws from changes (§4).

### 3.3 Migration + SQL mirror

Per `CLAUDE.md`'s schema-change rule: land both a Prisma migration (`packages/database/prisma/migrations/<date>_advisor_role/`) **and** a dated SQL file in `marketplace-app/db/` (this schema is read/written from Supabase directly by both mobile apps and the SQL RPCs), then update `marketplace-app/db/README.md`'s index. The SQL file needs:
- `alter type "UserRole" add value 'advisor'` (must run in its own transaction/commit before any statement that *uses* the new value, standard Postgres enum-add rule — do this as a standalone leading statement, not batched with the `resolve_offer_advisor` rewrite in the same file).
- `create table advisor_profiles (...)` mirroring the Prisma model.
- Confirm against the live schema before deploying, same caution `CLAUDE.md` calls out for the prior baselined migration set.

---

## 4. `resolve_offer_advisor` — subcity-first resolution

Rewrite the candidate/priority logic (currently city-only, `2026-08-02-offer-advisor.sql:39-78`) to prefer the listing's own subcity, falling back outward — the same shape as `resolveAssignmentChain` in `packages/api/src/assignment.ts:1-60` (Premium Broker → SubCity Admin → City Admin → escalate), reused here for consistency rather than inventing a third fallback shape in the codebase:

1. **Subcity match** — `role = 'advisor'`, `assignment_status = 'active'`, `advisor_profiles.assigned_sub_city_id = listing.sub_city_id`.
2. **City fallback** — no active advisor in that subcity → any active advisor whose subcity is in the same city (`sub_cities.city_id = <listing's city>`).
3. **Platform fallback** — no active advisor anywhere in the city → any active advisor platform-wide (mirrors today's unconditional fallback, so a managed offer never silently gets no advisor — this was the third-order review's explicit design goal for the *existing* resolver and should not regress).

Load-balancing tiebreak (`coalesce(ld.load,0) asc, random()`) stays unchanged within whichever tier resolves.

```sql
create or replace function public.resolve_offer_advisor(p_listing_id uuid)
returns uuid
language sql
security definer
set search_path = public
as $$
  with target as (
    select l.sub_city_id, sc.city_id
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.id = p_listing_id
  ),
  subcity_tier as (
    select p.id from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    where p.role = 'advisor' and p.assignment_status = 'active'
      and ap.assigned_sub_city_id = (select sub_city_id from target)
  ),
  city_tier as (
    select p.id from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    join public.sub_cities sc on sc.id = ap.assigned_sub_city_id
    where p.role = 'advisor' and p.assignment_status = 'active'
      and sc.city_id = (select city_id from target)
  ),
  platform_tier as (
    select p.id from public.profiles p
    where p.role = 'advisor' and p.assignment_status = 'active'
  ),
  candidates as (
    select id, 1 as tier from subcity_tier
    union all
    select id, 2 from city_tier where not exists (select 1 from subcity_tier)
    union all
    select id, 3 from platform_tier
      where not exists (select 1 from subcity_tier) and not exists (select 1 from city_tier)
  )
  select c.id
  from candidates c
  left join (
    select assigned_advisor_id, count(*)::int as load
    from public.offers
    where status in ('awaiting_owner', 'awaiting_tenant')
    group by assigned_advisor_id
  ) ld on ld.assigned_advisor_id = c.id
  order by c.tier asc, coalesce(ld.load, 0) asc, random()
  limit 1;
$$;
```

`submit_offer` and `submit_offer_on_behalf` call sites don't change — they already just call `resolve_offer_advisor(p_listing_id)` and store the result (`2026-08-02-offer-advisor.sql:144-146`, fixed for the on-behalf path in `963a1f4`).

---

## 5. `getAdvisorOfferQueue` and offer-facing reads

`packages/api/src/offers.ts:244-268` — swap the role check:

```ts
if (!['super_admin', 'advisor'].includes(actor.role)) {
  return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };
}
```

Add oversight reads for `city_admin`/`subcity_admin` (new — they need to see their advisors' queues to manage them, the same way `subcity_admin` already sees leads scoped to `assigned_subcity_admin_id` in `getLeads`, `packages/api/src/leads.ts:17-18`):

- `subcity_admin` → offers where `assigned_advisor.advisor_profile.assigned_sub_city_id = actor's own assigned_sub_city_id`.
- `city_admin` → offers where the advisor's subcity's `city_id` matches the admin's `assigned_city_id`.

This is a new branch in `getAdvisorOfferQueue`, not a new function — keep one query shape, add a `where` branch per role, matching the existing `subcity_admin`/`super_admin` branching style already used in `getLeads`.

No changes needed to `get_my_offers` / `get_offer_thread` / `get_offer_contact` in the SQL file (`2026-08-02-offer-advisor.sql:194-326`) — they read `assigned_advisor_id → profiles.full_name` generically and don't care which role sits at that FK.

---

## 6. Staff management — creation, scoping, block/unblock

### 6.1 `CREATABLE_ROLES` (`packages/api/src/users.ts:32-35`)

```ts
const CREATABLE_ROLES: Record<string, PortalRole[]> = {
  super_admin: ['super_admin', 'city_admin', 'subcity_admin', 'direct_owner', 'tenant'],
  city_admin: ['subcity_admin', 'city_finance', 'call_center_agent', 'advisor', 'direct_owner', 'tenant'],
  subcity_admin: ['advisor'],   // NEW key — subcity_admin's first creatable role
};
```

`ensureCanManageUsers()` (`users.ts:37-44`) currently hard-codes `['super_admin', 'city_admin']` — extend to include `subcity_admin`, but note this function gates the *whole* `createUser`/`listUsers`/etc. surface, not just advisor creation, so the extension must not accidentally grant `subcity_admin` access to unrelated admin-user actions. Recommended: keep `ensureCanManageUsers` open to `subcity_admin` (it already only authorizes down to what `CREATABLE_ROLES[actor.role]` allows, which for `subcity_admin` is `['advisor']` only) — the existing `allowed.includes(input.role)` check at `createUser` (`users.ts:336-339`) already fully constrains this, no extra guard needed beyond the role-list edit.

### 6.2 `createUser` scoping (`packages/api/src/users.ts:331-490`)

Add an `advisor` branch parallel to the existing `subcity_admin` branch:

```ts
if (input.role === 'advisor' && !input.sub_city_id) {
  return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city assignment is required for advisor.') };
}

if (input.role === 'advisor' && input.sub_city_id) {
  if (actor.role === 'subcity_admin') {
    const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
    if (!adminProfile || input.sub_city_id !== adminProfile.assigned_sub_city_id) {
      return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors to your own sub-city.') };
    }
  } else if (actor.role === 'city_admin') {
    const adminProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
    const targetSubCity = await prisma.subCity.findUnique({ where: { id: input.sub_city_id } });
    if (!adminProfile || !targetSubCity || targetSubCity.city_id !== adminProfile.assigned_city_id) {
      return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors within your assigned city.') };
    }
  }
}
```

And in the profile-creation transaction (mirroring the `subcity_admin` upsert at `users.ts:449-455`):

```ts
if (input.role === 'advisor' && input.sub_city_id) {
  await tx.advisorProfile.upsert({
    where: { id: authUserId },
    create: { id: authUserId, assigned_sub_city_id: input.sub_city_id },
    update: { assigned_sub_city_id: input.sub_city_id },
  });
}
```

### 6.3 Block / unblock / revoke (`packages/api/src/role-assignment.ts`)

- Add `'advisor'` to `BLOCKABLE_ROLES` (line 28-34).
- Add an `advisor` branch to `canManageAssignment` (after the `call_center_agent` branch, line 80-88):

```ts
if (target.role === 'advisor') {
  const ap = await prisma.advisorProfile.findUnique({
    where: { id: target.id },
    select: { assigned_sub_city: { select: { id: true, city_id: true } } },
  });
  if (!ap) return false;
  if (actor.role === 'city_admin') return ap.assigned_sub_city.city_id === adminCity;
  return false; // subcity_admin handled below, outside the city_admin branch
}
```

`canManageAssignment` is currently structured as "if `actor.role === 'city_admin'`, check target-role-specific scoping" (lines 48-89) with no `subcity_admin`-as-actor branch at all — `subcity_admin` cannot manage *anyone's* assignment today. This plan adds the **first** such branch:

```ts
if (actor.role === 'subcity_admin') {
  if (target.role !== 'advisor') return false;
  const adminSubCity = (
    await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    })
  )?.assigned_sub_city_id;
  if (!adminSubCity) return false;
  const ap = await prisma.advisorProfile.findUnique({
    where: { id: target.id },
    select: { assigned_sub_city_id: true },
  });
  return ap?.assigned_sub_city_id === adminSubCity;
}
```

- Add a `case 'advisor':` to the `switch (target.role)` in `setAssignment` (line 135-149): `await tx.advisorProfile.update({ where, data: roleFields });`.
- `getBlockImpact` (`role-assignment.ts:191-229`) — add an `advisor` branch computing `upcomingShowings`/`pendingDeals` analogues for offers: count of `Offer` rows with `assigned_advisor_id = profileId` and `status in ('awaiting_owner','awaiting_tenant')` (the in-flight-work count), since advisors don't own listings or showings directly — `activeListings` stays 0 for this role (mirrors why `local_broker`'s branch doesn't compute `pendingDeals` from a field advisors don't have).

---

## 7. Admin UI

### 7.1 ~~New route: `/admin/advisors`~~ → **RESOLVED: folded into `/admin/users/administrative`**

> **Decision (open decision 1, §10): folded in.** Advisor management lives on the existing staff screen, reached via the `Advisors` role tab (`UserTabs.tsx`) and, for a `subcity_admin`, as the only thing that screen shows them. No `/admin/advisors` route was created. The scope-creep risk §7.2 flags is contained by carving `/admin/users/tenants` out into its own `ROUTE_RULES` entry ahead of `/admin/users`, so the `subcity_admin` grant covers only the administrative list and the `/admin/users/{profileId}` detail page. The original analysis is kept below for context.


New page tree `apps/portal/src/app/[locale]/admin/advisors/` (list + `[advisorId]` detail), modeled on `apps/portal/src/app/[locale]/admin/users/administrative/page.tsx`'s `listUsers`/`getUserStats` pattern, but scoped via `role: 'advisor'` and a subcity column/filter instead of a city one. Detail view: block/unblock/revoke wired to the extended `role-assignment.ts` actions (§6.3), plus a read-only "current queue load" panel (reuse the oversight query from §5).

Alternative considered: fold advisor management into the existing `/admin/users/administrative` screen (it already branches by role via `UserManager`/`UserTabs`, `apps/portal/components/users/`). **Recommended over a new route** — smaller diff, and `city_admin`/`subcity_admin` already land there for other staff; a `subcity_admin` visiting today gets `rolesToFetch = ['subcity_admin', 'city_finance', 'call_center_agent']` (`administrative/page.tsx:32`) which itself needs a `subcity_admin`-can-only-see-`['advisor']` branch, and the `sub_city` column needs to appear conditionally when `role=advisor` is selected. Either approach touches `UserManager.tsx`/`UserTabs.tsx`/`user-meta.tsx` for the new role's display — a dedicated route is more isolated to build/review but duplicates list/filter chrome; extending the existing screen is less code but touches a shared component more staff roles depend on. **Decision needed from a human before implementation** (see §10, open decision 1).

### 7.2 `middleware.ts` `ROUTE_RULES`

If a dedicated route is chosen (§7.1):
```ts
{ prefix: '/admin/advisors', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
```
placed above the generic `/admin` catch-all (`middleware.ts:69`), same pattern as every other specific rule in that array.

If folded into `/admin/users/administrative` instead, no new `ROUTE_RULES` entry is needed — `/admin/users` is already `['super_admin', 'city_admin']` (`middleware.ts:56`) and would need `'subcity_admin'` added, which is a broader grant than just advisor management (it's the same screen finance/call-center staff live on) — worth flagging as a scope-creep risk of the "fold in" option.

### 7.3 `Sidebar.tsx`

New nav entry (`apps/portal/components/layout/Sidebar.tsx`, alongside the `Brokers`/`Call Center` entries at lines 75-83):
```ts
{ name: 'Advisors', href: '/admin/advisors', icon: UserCheck, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
```

---

## 8. Migration of existing advisor-shaped data

`Offer.assigned_advisor_id` today points at `call_center_agent` profiles (populated by the pre-change `resolve_offer_advisor`). Once `advisor` becomes a real role with its own pool:

- **Existing in-flight offers** (`status in ('awaiting_owner','awaiting_tenant')`) keep their current `assigned_advisor_id` pointing at a `call_center_agent` — do **not** reassign live negotiations mid-flight just because the resolver logic changed; the FK is still valid (`Profile`, not role-typed) and `getAdvisorOfferQueue`'s `super_admin` branch (`assigned_advisor_id: {not: null}`) still surfaces them regardless of the pointed-to profile's role. Only add the `role = 'advisor'`-scoped self-view for the *new* role — `call_center_agent`s who already have offers assigned keep seeing them via whatever surface they used before this change (their `getAdvisorOfferQueue` access needs to stay live until their open offers close, or those offers become invisible to their assignee — see open decision 2, §10).
- **New offers** from the moment `resolve_offer_advisor` is redeployed only draw from `role = 'advisor'` — meaning **advisor accounts must exist and be scoped to real subcities before this SQL ships**, or every new managed offer falls through to the platform-tier fallback with zero candidates and gets `assigned_advisor_id = NULL` (silently reproducing the exact on-behalf bug Phase 0b just fixed, for a different reason). **Sequencing requirement: provision at least one active `advisor` per subcity (or accept the city/platform fallback tiers as the interim state) before deploying the resolver rewrite.**
- No backfill of `call_center_agent → advisor` is proposed — these are different jobs going forward (§1); a `call_center_agent` should be explicitly re-provisioned as `advisor` by their `city_admin`/`subcity_admin` if that's the intended transition for a given person, not auto-converted.

---

## 9. Sequencing

Independent, low-risk-first, mirroring the third-order review's own Phase 0a/0b/0c approach (three small PRs, not one big one):

> **Status:** all five steps implemented **and applied**, C2.3 included.
> Deployed to project `axsprpztosatvolqnyvm` on 2026-09-23, in this order:
>
> 1. `marketplace-app/db/2026-09-23-advisor-role.sql` — enum value + `advisor_profiles`.
> 2. `marketplace-app/db/2026-09-23-lead-owning-advisor.sql` — `leads.owning_advisor_id`
>    (+ FK + index) and the `_attach_or_create_offer_lead` rewrite.
> 3. `marketplace-app/db/2026-09-23-advisor-resolver-cutover.sql` — step 4.
> 4. `marketplace-app/db/2026-09-23-advisor-continuity-resolver.sql` — C2.3, which
>    supersedes 3's `resolve_offer_advisor` and changes its signature.
>
> Verified post-apply: `advisor_profiles` and `leads.owning_advisor_id` exist with
> their FK/index, `resolve_offer_advisor` is the two-arg version, both
> `submit_offer` and `submit_offer_on_behalf` pass the buyer, and
> `_attach_or_create_offer_lead` writes `owning_advisor_id`. A live call on a
> high-value listing resolves to an active `call_center_agent` via tier 4 rather
> than NULL — file 3 alone raises the "NO active advisors exist" warning, which is
> exactly what file 4 neutralises, so **the two must always ship together.**
> §8's "provision an advisor before the cutover" requirement is therefore no longer
> a blocker; provisioning real advisors is now a quality step, not a safety one.
>
> Prisma migrations `20260923130000_advisor_role` and
> `20260923140000_lead_owning_advisor` are recorded in `_prisma_migrations` via
> `migrate resolve --applied`, matching the applied DDL.
>
> **Two deploy traps this apply surfaced, worth knowing before the next one:**
> `DIRECT_URL` lives in the repo-root `.env` and is *not* exported into an
> interactive shell, so a bare `psql "$DIRECT_URL"` silently connects to a local
> database and every statement fails with "relation does not exist" — source the
> file first (`set -a && . ./.env && set +a`) and use `-v ON_ERROR_STOP=1`. And
> `prisma migrate resolve` reads that env itself, so it will happily mark a
> migration applied on production even when the psql run it was paired with never
> touched production — check the schema, not the exit code.

1. **Schema** ✅ — `advisor` enum value + `AdvisorProfile` model + Prisma migration + mirrored SQL file + `db/README.md` update. No behavior change yet (nothing reads/writes the new table).
2. **Staff management** ✅ — `CREATABLE_ROLES`, `createUser` advisor branch, `role-assignment.ts` block/unblock/revoke branches (§6). Ships a working "create and manage an advisor" flow with **zero** effect on the live offer pipeline (advisors exist but nothing assigns offers to them yet).
3. **Admin UI** ✅ — `/admin/advisors` (or the folded-in alternative, per the decision in §7.1) + Sidebar + `ROUTE_RULES`. Lets `city_admin`/`subcity_admin` actually provision advisors through the UI instead of only via a direct `createUser` call, and is the natural checkpoint to seed real advisor accounts before step 4 goes live.
4. **Resolver cutover** ✅ (code) — `resolve_offer_advisor` (§4) and `getAdvisorOfferQueue` (§5), **deployed together only after** step 3 has produced at least one active advisor per subcity that needs one (§8's sequencing requirement). This is the only step with live-pipeline blast radius — every new high-value offer's advisor assignment depends on it. Two things the plan didn't anticipate had to ship with it, or the cutover would have routed offers to advisors who could not reach them:
   - **Portal admission.** `advisor` was absent from `PORTAL_STAFF_ROLES` (`packages/api/src/types.ts`) and the proxy's `PORTAL_ROLES` mirror, so an advisor could not sign in at all. Both now include it, and `advisor` joins `ALL_STAFF` for the `/admin` baseline (dashboard/notifications/settings) at the same tier `call_center_agent` already sits at.
   - **A queue surface.** `/admin/call-center/offers` gets its own `ROUTE_RULES` entry ahead of the agents-only `/admin/call-center` rule, admitting `advisor` plus the two oversight roles; the Sidebar entry and the page's own guard match. The oversight view is read-only — §5's new branches are reads, and `resolveAdvisorOffer` (the write path behind nudge/outreach/note) stays `super_admin` + `advisor` + `call_center_agent`, because the action log's `advisor_id` must name whoever actually made the call.
5. **Ownership continuity** ✅ — `Lead.owning_advisor_id` (third-order review §16 item 2 / §17 Phase 3b). Originally deferred out of this plan; implemented once steps 1–4 made advisor identity unambiguous. What shipped:
   - **Schema.** `Lead.owning_advisor_id` — nullable, `onDelete: SetNull`, indexed `[owning_advisor_id, status]`, FK to `profiles` for the same reason `Offer.assigned_advisor_id` is (§3.2): a pre-split `call_center_agent` can legitimately own an in-flight case. Prisma migration `20260923140000_lead_owning_advisor` + mirror `marketplace-app/db/2026-09-23-lead-owning-advisor.sql`, indexed in `db/README.md`. Additive, **no backfill** — every reader treats `NULL` as unowned, so historical leads are unaffected.
   - **Path A** (`qualifyLead`, `packages/api/src/contact-attempts.ts`). Qualification is where a Path-A case first gets an owner — before it, the lead is an unworked queue item. The stamp is **not** `actor.id`: since the split, the qualifier is a `call_center_agent` (intake) and the advisor is a different role (§1); `qualified_by_id` stays the historical "who ran the interview" fact. Resolution runs in new `packages/api/src/advisor-ownership.ts` and is a no-op when the lead already has an owner, so re-qualifying never reassigns a case.
   - **Continuity.** `resolveOwningAdvisorId()` prefers the advisor already working this customer on another live lead — **across listings**, which is the point (Lead is listing-scoped, the relationship is not) — gated on that incumbent still being `assignment_status = 'active'`. Only with no incumbent does it fall through to the `resolve_offer_advisor(listing)` RPC, i.e. the same sub-city → city → platform tiering and least-loaded tiebreak §4 gave offers. Calling the SQL rather than porting it to TypeScript is the third-order review §15's explicit conclusion — one algorithm, one place to change it. Note this means Path A draws from whatever pool the *deployed* resolver uses: until the step-4 cutover is applied it is still `call_center_agent`, which degrades correctly rather than resolving to nothing.
   - **Path B** (`_attach_or_create_offer_lead`, in the step-5 SQL). Copies the accepted offer's `assigned_advisor_id` onto the lead it creates. On the dedup path it fills the field only when the existing lead is unowned (`coalesce`), so an incumbent is never displaced, and the offer is **not** re-pointed at the lead's advisor — no mid-negotiation reassignment (§8). The two can therefore disagree after a collision, by design: the Offer records who negotiated, the Lead records who owns the case.
   - **Notification.** `showing_scheduled_tenant` now names the advisor when the lead has one (`createShowing` passes `advisor_name`; the template omits the sentence entirely when it's empty). This is the review's "advisor name in the showing-scheduled tenant notification" item — the visitor is a local rep, structurally not the advisor (§8 of the first audit), so naming the advisor is what keeps the customer's point of contact continuous across that handoff.
   - **Reads/UI.** `getLeads`/`getLeadDetail` include the owning advisor (+ their sub-city); `/admin/leads/[id]` shows a "Case Owner" card, deliberately separate from the showing-rep field it must not be confused with. `getLeadForQualification` returns `owning_advisor_name` and the call-center qualification card shows it after the first save.
   - **C2.3 — resolver-level continuity** ✅ (`marketplace-app/db/2026-09-23-advisor-continuity-resolver.sql`). Originally left open here because the first audit specs it on `CustomerIdentity` (C1.2, Phase 2, not built); implemented instead on the tenant's `profiles.id`, the same identity signal the existing dedup paths already trust and the only one available today. `resolve_offer_advisor` gains a **tier 0 incumbent** — an advisor already owning a non-terminal Lead of this tenant or assigned to another of their open Offers — which beats load-balancing, so Scenario 8 ("a customer with an active Lead who submits a new Offer gets the same advisor") now holds for offers as well as leads. The signature becomes `(p_listing_id, p_tenant_id default null)`; the one-arg version is dropped because keeping both makes every existing call ambiguous. `submit_offer` and `submit_offer_on_behalf` are redefined to pass the buyer — the *represented* tenant in the on-behalf case, never the acting agent. `resolveOwningAdvisorId` collapses to a thin wrapper over the RPC, since its TypeScript continuity check is now strictly subsumed by tier 0 — one algorithm, in one place (§15). When `CustomerIdentity` lands, the `incumbent` CTE's two `exists` clauses are the only thing that widens.
   - **Tier 4, transitional** — the same file adds a legacy tier: with **no** active advisor anywhere, fall back to an active `call_center_agent`. This removes §8's sequencing requirement as a blocker. Tier 3 was supposed to guarantee "a managed offer never silently gets no advisor", but that guarantee is void at zero advisors — exactly the live state — so without tier 4 the cutover NULLs every new high-value offer's assignee. Agents still reach those offers (`call_center_agent` is still in `getAdvisorOfferQueue`'s self-scoped branch, open decision 2). It is inert the moment one active advisor exists, and should be deleted once the roster is real.

---

6. **Closing the gaps** ✅ — three things steps 1–5 left behind, found by auditing the code against this plan rather than trusting its own ✅ marks:
   - **The case owner had no way to see their cases.** Step 5 wrote `Lead.owning_advisor_id` and rendered it everywhere *except* to the advisor it names: `getLeads` and `getLeadDetail` (`packages/api/src/leads.ts`) branch on `subcity_admin`/`city_admin`/`call_center_agent` and fall through to `UNAUTHORIZED` for everyone else, and the Sidebar's `Leads` entry omitted `advisor`. An advisor could be handed a case at qualification and never open it. Both reads now take an `advisor` branch scoped to `owning_advisor_id = actor.id` — the scope is the set of cases they *own*, not a geography, which is the whole point of the field. `updateLeadStatus` gets the matching ownership check so the legacy status path can't be used to reach someone else's lead. Note `/admin/leads` needed no `ROUTE_RULES` entry: it has no rule of its own and falls to the `/admin` `ALL_STAFF` catch-all, which already admits `advisor` (step 4's portal-admission fix).
   - **Blocking an advisor did not stop them writing.** `assertActiveAssignment()` (`packages/api/src/session-security.ts:139`) is documented in `CLAUDE.md` and in `role-assignment.ts`'s own header as the thing that makes `blocked` read-only, is unit-tested — and was **called from nowhere in the repo**. So §6.3's block did exactly one thing: drop the advisor from the resolver's candidate pool. Every case already assigned to them stayed fully writable. The gate now guards the three portal write paths on this pipeline: `recordAdvisorAction` (the advisor's only write) and `respondToOfferOnBehalf` / `submitOfferOnBehalf` (whose RPC gate `_require_call_center_agent` checks *role*, never assignment status). **The wider hole is still open** — no other portal action calls it either; that is a separate sweep, not an advisor-role item.
   - **A revoked advisor's work was stranded** (§10 decision 2's inverse, below). `reassignAdvisorWorkload(profileId)` in `role-assignment.ts` hands every open offer and non-terminal owned lead to a freshly resolved advisor, one at a time against each case's **own** listing and tenant — so a hand-over goes through the same continuity/sub-city/city/platform tiering and least-loaded tiebreak as an original assignment (§15: one algorithm, one place). A single bulk reassignment to one successor would have ignored geography and dumped the caseload on whoever resolved first. Unresolvable cases are set to `NULL`, never left on a dead pointer: `NULL` is the state every reader already handles and `super_admin` still sees, whereas a stale pointer hides the case in the queue of someone who cannot act. `revokeStaff` runs it automatically after the status write — which is also what makes it correct, since the resolver only returns `active` profiles and the departing advisor is already out of the pool by then. A hand-over failure does not fail the revocation: access removal is the security-critical half and stands alone. `call_center_agent` is included as a target role because pre-cutover offers legitimately point at agents (§8), and revoking one strands them identically. Blocking still leaves work in place, as §6.3 promises and the block-impact panel states; the `Reassign Workload` button on the user-detail page covers the blocked case and doubles as the retry. Covered by `packages/api/src/__tests__/advisor-workload.test.ts`.

---

## 10. Open decisions for a human

1. ~~**§7.1** — dedicated `/admin/advisors` route vs. folding into `/admin/users/administrative`.~~ **RESOLVED: folded in** (see §7.1). `/admin/users/tenants` got its own preceding `ROUTE_RULES` entry so the `subcity_admin` grant stays narrow.
2. ~~**§8** — when `resolve_offer_advisor` cuts over to `advisor`-only, do existing `call_center_agent`s with open `assigned_advisor_id` offers keep queue access until those offers close, or is there a one-time reassignment pass to real `advisor` accounts?~~ **RESOLVED: keep access until closed**, the recommended option — step 4 ships with `call_center_agent` still in `getAdvisorOfferQueue`'s and `resolveAdvisorOffer`'s self-scoped branch. No backfill, no mid-negotiation reassignment; that view drains to empty on its own as pre-cutover offers close, and the role can be dropped from both lists once it does. ~~**Still open as the inverse case:** an offer whose advisor is later blocked keeps pointing at them (`getBlockImpact` surfaces the count, §6.3) — reassigning those is unbuilt in either direction.~~ **RESOLVED in step 6:** revoking runs the hand-over automatically (a revoked advisor can never work the case, so leaving it is strictly worse); blocking does not (they keep working their cases to a close, per §6.3), but `Reassign Workload` on the user-detail page triggers it manually for either state.
3. ~~**Naming/UX only** — should `call_center_agent` be renamed in-UI (e.g. "Intake Agent") once "Advisor" exists as a separate, more customer-facing title, to avoid operator confusion between the two staff types?~~ **RESOLVED: renamed to "Intake Agent"** (step 6). Display label only — `ROLE_LABELS.call_center_agent` in `apps/portal/components/users/user-meta.tsx`, the matching `UserTabs` tab, and the administrative-screen description. The enum value, the database, and every role check stay `call_center_agent`. The Sidebar's `Call Center` nav entry is deliberately **not** renamed: it names a workspace (`/admin/call-center`, the intake queue), not a role, and moving it would relocate the queue in muscle memory without addressing the confusion, which was on the staff list where both roles now appear side by side.
