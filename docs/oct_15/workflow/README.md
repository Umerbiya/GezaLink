# GezaLink Workflow by Role — Index

**Audit date:** 2026-10-15 · **Branch audited:** `workflow-rewrite`
**Method:** read from code, not from older docs. Sources: `packages/api/src/domain/permissions.ts` (the permission matrix), `apps/portal/lib/route-rules.ts` + `sidebar-nav.ts` (portal gates and navigation), the server-action modules in `packages/api/src/*.ts` and `public/*.ts`, the Expo apps' route trees, and `docs/architecture/workflow.md` (read from git `HEAD`, because the `docs/` tree is currently deleted in the working copy).

Where a role doc and the code disagree, **the code wins**. Each role doc names the file that enforces its rules.

---

## 1. The roles

| # | Doc | Role (DB value) | Surface | Scope |
|---|---|---|---|---|
| 1 | [01-super-admin.md](01-super-admin.md) | `super_admin` | Portal | Whole platform |
| 2 | [02-city-admin.md](02-city-admin.md) | `city_admin` | Portal | One city |
| 3 | [03-subcity-admin.md](03-subcity-admin.md) | `subcity_admin` | Portal (+ partner-app) | One sub-city |
| 4 | [04-city-finance.md](04-city-finance.md) | `city_finance` | Portal | One city, deals only |
| 5 | [05-intake-agent.md](05-intake-agent.md) | `intake_agent` | Portal | N cities (`intake_city_assignments`) |
| 6 | [06-advisor.md](06-advisor.md) | `advisor` | Portal | One sub-city + the requirements they own |
| 7 | [07-local-broker.md](07-local-broker.md) | `local_broker` (tier: standard / verified / premium) | partner-app | Own listings; assigned showings |
| 8 | [08-owner.md](08-owner.md) | `tenant` with `Profile.is_owner = true` | marketplace-app + portal `(public)` | Own listings |
| 9 | [09-tenant-customer.md](09-tenant-customer.md) | `tenant` (and guests) | marketplace-app + portal `(public)` | Own data |
| – | [10-system-automation.md](10-system-automation.md) | cron / system | `apps/scheduler` → `apps/api` | — |

There is **no `direct_owner` role and no `call_center_agent` role** any more. Ownership is a flag on a tenant; `intake_agent` replaced the call-center role.

## 2. The one-paragraph model

> **Intake finds and qualifies; an advisor owns the requirement; the broker or owner owns the property; showings can be delegated without moving ownership; an accepted offer becomes a deal; finance verifies the deal.**

```text
 Tenant / guest ──► INQUIRY ──► CUSTOMER ──► REQUIREMENT (current_advisor_id = THE owner)
  (app, web, phone)   intake      one per      │  shortlist · activities · follow-ups
                      handles     person       ├─ SHOWING   (executor_id runs it; never ownership)
                                               └─ OFFER ── accepted ──► AGREEMENT (paper, captured by staff)
                                                                              │ closed by the designated closer
                                                                              ▼
                                                          DEAL ──► City Finance verifies ──► ledger · invoice · payouts
                                                                              │
                                                                   requirement → fulfilled
PROPERTY SIDE (owner or broker) owns the LISTING and answers offers on it.
```

## 3. Who does what — one-page matrix

`✓` = may act · `scope` = only inside their own city/sub-city/requirements · `–` = no · **never** = explicitly prohibited, even if another rule would allow it.

| Capability | Super Admin | City Admin | SubCity Admin | City Finance | Intake | Advisor | Broker | Owner | Tenant |
|---|---|---|---|---|---|---|---|---|---|
| Create geography (cities / sub-cities) | ✓ | – | – | – | – | – | – | – | – |
| Create staff accounts | ✓ (super, city, subcity, tenant) | scope (subcity, finance, intake, advisor, tenant) | scope (advisor only) | – | – | – | – | – | – |
| Block / revoke staff | ✓ | scope | scope (advisors) | – | – | – | – | – | – |
| Approve broker applications | ✓ | scope | scope | – | – | – | – | – | – |
| Change broker tier | ✓ | ✓ | **cannot** (any change) | – | – | – | – | – | – |
| Approve / reject listings | ✓ | scope | scope | – | – | – | – | – | – |
| Create / edit listings | ✓ | scope | scope | – | – | – | own | own | – |
| Handle inquiries, qualify requirements | ✓ | – | – | – | scope | – | – | – | – |
| Own a requirement, work the customer | ✓ | – | – | – | until assigned | **owner** | – | – | – |
| Book / assign a showing | ✓ | assign | assign | – | scope | owner | – | – | – |
| Run a showing (OTP, start, complete) | **never** | only if assigned | only if assigned | – | – | only if assigned | premium, if assigned | – | – |
| Submit / respond to offers — customer side | – | – | – | – | – | on behalf (consent) | – | – | own |
| Respond to offers — property side | on behalf | – | on behalf | – | on behalf (consent call) | **never** | premium / listing responder | ✓ | – |
| Capture the paper Agreement | **never** | if capturer | if capturer | – | **never** | if capturer | premium, if capturer | – | – |
| Close the deal | ✓ (support) | designated closer | designated closer | – | – | **never** | premium, if designated closer | – | – |
| Verify deal / settle payouts | override | read | read | ✓ | – | – | – | – | – |
| Commission rules | ✓ edit | propose | – | – | – | – | – | – | – |
| System configuration | ✓ | phone/WhatsApp/Telegram only | – | – | – | – | – | – | – |
| Audit logs | ✓ | scope | – | – | – | – | – | – | – |

The exact, row-by-row version is `PERMISSION_MATRIX` in `packages/api/src/domain/permissions.ts`.

## 4. Rules that apply to every role

1. **Three authorization layers; SQL wins.** (a) the permission matrix — who, by role/scope/relationship; (b) domain preconditions with their own error codes (`executor_frozen`, `offer_not_accepted`, `code_mismatch`…); (c) SQL gates (`_require_showing_executor`, `_require_agreement_capturer`, `_designated_closer`, transition guard triggers). Route rules and the sidebar only decide what is *shown*.
2. **Authority comes from relationship, not title.** The assigned `executor_id` runs a showing. An agreement *capturer* (`filled_by_id`) fills and witnesses the paper. Only the *designated closer* closes the deal. The designated-closer cascade is **Premium Broker → SubCity Admin → City Admin**, skipping blocked/revoked people.
3. **Assignment status.** `active` = normal. `blocked` = can sign in and read, **cannot write** (enforced at the action layer). `revoked` = hard block: no portal entry, immediate deny-list. Only a hierarchical superior may block/revoke, and never oneself.
4. **Scope is fail-closed.** A missing city/sub-city id denies a scoped role. `super_admin` is the only unscoped role.
5. **Statuses are never written directly.** Requirement, offer, showing and customer status change only through `_transition_*` SQL functions; a trigger rejects every other writer.
6. **Staff reauthentication.** Money-moving and security actions (verify deal, approve/settle payout, reset credentials) require a recent re-auth (`requireRecentReauth`). Portal login 2FA is off by default and enabled with `REQUIRE_2FA`.
7. **Every action is audited** (`audit_logs`, `on_behalf_actions`, `offer_events`, `agreement_events`, `requirement_advisor_events`) — append-only.

## 5. Entities and lifecycles (shared reference)

| Entity | Statuses | Terminal |
|---|---|---|
| Requirement | `new → qualifying → active ⇄ paused → fulfilled / cancelled / expired` | fulfilled, cancelled, expired |
| Showing | `requested → confirmed → in_progress → completed / no_show / cancelled` | completed, no_show, cancelled |
| Offer | `draft → submitted ⇄ countered → accepted / rejected / withdrawn / expired`; `accepted → fell_through` | rejected, withdrawn, expired, fell_through |
| Agreement | `draft → filled → tenant_signed → owner_signed → photo_uploaded → … → verified` | verified |
| Agreement code | `issued → allocated_to_actor → bound_to_agreement → consumed_on_deal` (or `voided`) | consumed, voided |
| Listing | `draft → pending_verification → active → under_offer/rented/sold/closed/expired` | rented, sold, closed |
| Deal | `pending_financial_verification → verified / rejected` | verified, rejected |
| Payout | `pending → approved → payment_submitted → settled` (or `rejected`) | settled, rejected |
| Customer | `active ⇄ inactive ⇄ blocked` | — |

A returning customer always gets a **new** requirement; terminal states are never reopened.

## 6. Documents in this folder

- This index, the nine role docs, and [10-system-automation.md](10-system-automation.md) (what runs without a person).
- Each role doc has the same sections: **Who they are → Access & scope → Daily workflow → Feature list (by screen) → What they cannot do → Hand-offs → Source of truth**.

## 7. Audit findings worth knowing

These are discrepancies noticed while auditing. None were changed.

1. **Stale docs.** `partner-app/README.md` still describes Supabase auth and a `close-deal/[leadId]` route; the app is now on `@Gezalink/api-client` and the route is `close-deal/[offerId]`. `marketplace-app/TO_BE_IMPLEMENTED.md` and `README.md` are template/historical. Treat code as authoritative.
2. **`docs/` is deleted in the working tree** (`git status` shows ~50 `D` entries including `docs/architecture/workflow.md`). The files exist in `HEAD`. Nothing was restored or checked out; this folder was written fresh.
3. **Sidebar vs. route rules.** `/admin/pending-deals` appears in the Finance nav for `super_admin`/`city_finance`, but there is no `pending-deals` page directory under `apps/portal/src/app/[locale]/admin/`. Probable dead link; verify before relying on it.
4. **`/admin/activity` has a route rule and nav links but no `page.tsx`** under `admin/`. Same caveat.
5. **Disputes** (`disputes.ts`) are modelled on `showing_request_id` + `frozen_amount` (a held-funds model). Whether the held-funds flow is still live in the rewritten showing workflow was not verified; the portal screens exist and are role-gated as documented.
6. **City Finance deal.verify scope.** The matrix transcribes `city_finance` on verify/reject/finance as not city-scoped; `finance.ts` adds its own per-deal city check. The doc follows the code.
7. **Super Admin can close a deal through the portal** (accepted 2026-10-08, documented support access) but the mobile RPC admits only the designated closer.
8. **`partner-app` also serves `subcity_admin`** (tab bar hides broker tabs for that role and exposes Schedule), so the SubCity Admin has a mobile surface for running showings.
9. **Offer actor labels** still report `tenant`/`owner` on the mobile RPC output for shipped 1.1.0 builds (`_offer_actor_label`) while the table stores `customer`/`property`.
