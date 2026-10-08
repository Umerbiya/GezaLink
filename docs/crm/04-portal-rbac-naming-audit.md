> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](../architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# CRM Diagnostic Audit — Portal Role / Routing / RBAC Naming

**Date:** 2026-10-01
**Scope:** `apps/portal/src/middleware.ts` (ROUTE_RULES/RBAC logic), `apps/portal/components/layout/Sidebar.tsx`, `UserRole` enum + `Profile` model in `packages/database/prisma/schema.prisma`, `apps/portal/src/app/[locale]/admin/{call-center,advisor,leads,users}/**` (page titles/breadcrumbs), `packages/api/src/role-assignment.ts` (`CREATABLE_ROLES`/`canManageAssignment`).
**Method:** Independent judgment — existing code not assumed correct.

---

## 1. Sidebar/route naming vs actual role audience

**"Leads" is a reused label for the same underlying `Lead` table, shown under three different names.** `apps/portal/src/app/[locale]/admin/leads/page.tsx` calls `getLeads()`; `apps/portal/src/app/[locale]/admin/advisor/cases/page.tsx` calls the *identical* `getLeads()` action (comment at `cases/page.tsx:7-13` says so explicitly) and labels it "My Cases". `Sidebar.tsx` has the same route (`/admin/leads`) duplicated twice — once under "Marketplace" for `super_admin/city_admin/subcity_admin` (`Sidebar.tsx:187`) and once under "Call Center" for `call_center_agent` only (`Sidebar.tsx:161`), with a comment acknowledging it's "Same route/data... duplicated here". So one table surfaces as "Leads" (oversight), "My Cases" (advisor), and is also one of the 5 queues feeding "Call Requests" (ContactAttempt-based intake, a *different* upstream model). A newcomer reading nav labels alone would not guess "Leads" and "My Cases" are the same data, or that "Call Requests" is a different, earlier-stage model.

**`/admin/schedule` and `/admin/showings` are allowed to `super_admin` by RBAC but have no sidebar entry for `super_admin`.** `apps/portal/lib/route-rules.ts:112` and `:130` both include `super_admin`; `Sidebar.tsx:194` (Showings) and `:197` (Schedule) list only `['city_admin','subcity_admin','advisor']` / `['subcity_admin','city_admin']` — no comment explains the omission (unlike the deliberately-documented Advisor/CC-Dashboard exclusions at `Sidebar.tsx:60-65`). Net effect: `super_admin` can reach these pages by URL (and the showings page itself re-checks and permits `super_admin`, `apps/portal/src/app/[locale]/admin/showings/page.tsx:19`) but can't discover them from the nav — a "reachable but hidden" gap, likely an oversight rather than intent.

**`/admin/lease-contracts` has no specific `ROUTE_RULES` entry at all**, so it falls through to the catch-all `allowed: ALL_STAFF` (`route-rules.ts:131`) — every staff role, including `call_center_agent`, `city_finance`, `advisor`. The page itself (`lease-contracts/page.tsx`) does no role check either. Sidebar only links it for `city_admin`/`subcity_admin` (`Sidebar.tsx:220`). See §3 for how this resolves at the data layer.

**"Call Requests" for the hub landing page** (`/admin/call-center`, `Sidebar.tsx:126`) is itself a slight misnomer: per the surrounding comment (`Sidebar.tsx:119-126`) that one entry is actually 5 tabs — Call Requests, Property Requests, Offer Queue, Ghost Queue, Lister Verification — so the nav label names only one of five workflows living behind it.

## 2. Role hierarchy sanity check

The vertical chain (`super_admin > city_admin > subcity_admin`) plus laterals (`city_finance`, `call_center_agent`) reads coherently as a brokerage org chart, confirmed by `canManageAssignment()` in `packages/api/src/role-assignment.ts:50-120` which encodes exactly that reporting structure (city_admin manages subcity_admin/local_broker/city_finance/call_center_agent/advisor within their city; subcity_admin manages only advisors in their sub-city).

**`call_center_agent` is a stale name for the role's actual scope.** `UserRole` enum comment (`schema.prisma:20-21`) still calls it "Operates the managed-marketplace contact center," but `Sidebar.tsx`'s Call Center section (lines 117-161) shows the role also owns Property Requests (find-me briefs), Ghost Queue follow-up, and Lister Verification chasing — none of which is "call" intake. The name reads as phone-only to an outsider; the actual job is closer to "intake/customer-ops agent."

**`advisor` vs `call_center_agent` is a genuine two-way split that could read as a confusing three-way split**, except `local_broker` is *not* a portal-staff role at all — it is absent from `PORTAL_ROLES` (`route-rules.ts:23-30`) and `PORTAL_STAFF_ROLES` (`packages/api/src/types.ts:45-55`), meaning a `local_broker` cannot log into the portal; they operate exclusively through `partner-app`. The portal's "Brokers" nav entry (`Sidebar.tsx:181`) is admins *viewing* brokers, not broker self-service. So within the portal it really is a two-way split (agent = intake/qualification, advisor = named offer-negotiation owner on managed listings — `schema.prisma:22-26`), but nothing in the UI or role name tells a call-center manager that `local_broker` is a third, mobile-only actor that never appears as a portal session — easy to misread as a missing third portal role rather than an intentionally separate app.

**`direct_owner` is dead-but-not-dead naming.** The enum still carries it (`schema.prisma:30`) and `CREATABLE_ROLES` (`packages/api/src/users.ts:42-43`) still lists it as creatable by `super_admin`/`city_admin`, and the admin "create tenant" UI still offers it as a picker value (`UserManager.tsx:148`). `createUser` correctly translates it server-side into `role: 'tenant', is_owner: true` (`users.ts:552-554`) — so behaviorally it's fine — but the UI/API surface still speaks a role name the schema comment calls "retired," which is confusing for anyone reading the create-user form literally.

## 3. RBAC consistency (spot checks)

- **`/admin/lease-contracts`** — middleware/sidebar are the *loosest* link in the chain (any staff role can navigate there; no page-level check), but `getLeaseContracts()` (`packages/api/src/leases.ts:8-32`) is properly gated: `subcity_admin`/`city_admin` get scoped results, `super_admin` gets everything unscoped, and every other role (`city_finance`, `call_center_agent`, `advisor`) gets `UNAUTHORIZED`. Net result is safe but produces a dead "Failed to load leases: Unauthorized" page for roles that can reach the URL but have no nav link and no real access — a visible-but-broken route, not a leak.
- **`/admin/schedule`** — middleware restricts to `['super_admin','city_admin','subcity_admin']` (`route-rules.ts:112`); the page itself has *no* role check and relies entirely on the underlying actions (`getFieldSchedule`/`getFieldContext`/`getScheduleReps` in `packages/api/src/subcity-field.ts`) which each independently call `requirePortalActor()` plus scope logic (`canOversee()`, city/sub-city filtering at `subcity-field.ts:298, :569`). Consistent in outcome, but the authorization logic is duplicated across three separate action functions rather than centralized — a maintenance risk if one is edited and the others aren't.
- **`/admin/call-center`** (hub) — middleware allows `['super_admin','call_center_agent']` (`route-rules.ts:111`); the page redundantly re-checks the same two roles itself (`call-center/page.tsx:27`) — belt-and-suspenders, consistent, no gap.
- **`/admin/advisor`** — middleware admits `super_admin`/`advisor`/`city_admin`/`subcity_admin` read-only for admins (`route-rules.ts:120`); `advisor/page.tsx:17` then redirects anyone who isn't literally `advisor` to `/admin`, meaning `city_admin`/`subcity_admin` are RBAC-permitted by middleware into a tree whose index page immediately bounces them — intentional per the in-file comment, but worth flagging as another "permitted-then-redirected" pattern alongside showings/schedule.

## 4. UI copy vs underlying model mismatches

- Sidebar labels "Advisors" vs "Administrators" for the exact same route/data (`/admin/users/administrative`), switched by `role === 'subcity_admin'` (`Sidebar.tsx:102-107`) — defensible (a subcity_admin only ever sees advisors there) but means the same screen literally renders under two different titles depending who's looking, which could confuse a city_admin and subcity_admin comparing notes about "the Administrators page."
- "Advisor Queue" (city/subcity admin label) vs "Offer Queue" (advisor's own label) for the same `/admin/call-center/offers` route (`Sidebar.tsx:173-180`) — same pattern, same risk.
- "Advisors' Deals" vs "Deals" for `/admin/advisor/deals` (`Sidebar.tsx:203-210`) — same pattern again, now three instances of one route wearing two names depending on viewer role, with no in-app indication they're the same screen.
- The role badge shown in `UserDetail`/`UserManager` for an owner-flagged tenant renders the enum value "direct_owner" → "Property Owner" (`user-meta.tsx:26`), which is a sensible display translation, but a reader of `AuditLogTable.tsx:42` (which still filters/displays raw role strings including `local_broker`, `direct_owner`, `tenant`) sees the literal enum names rather than the friendlier labels, so the same retired role name leaks into audit-log UI inconsistently with how it's dressed up elsewhere.

## Key files cited

- `apps/portal/src/middleware.ts`
- `apps/portal/lib/route-rules.ts` (ROUTE_RULES, PORTAL_ROLES)
- `apps/portal/components/layout/Sidebar.tsx`
- `packages/database/prisma/schema.prisma` (UserRole enum ~line 14, Profile model ~line 883, Lead model ~line 1810)
- `packages/api/src/role-assignment.ts` (canManageAssignment, BLOCKABLE_ROLES)
- `packages/api/src/users.ts` (CREATABLE_ROLES line 41-45, createUser direct_owner translation line 552-554)
- `packages/api/src/leases.ts`, `packages/api/src/subcity-field.ts`
- `apps/portal/src/app/[locale]/admin/{leads,advisor,call-center,users,showings,schedule,lease-contracts}/page.tsx`
