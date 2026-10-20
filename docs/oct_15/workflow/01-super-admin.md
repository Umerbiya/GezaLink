# Super Admin (`super_admin`)

## 1. Who they are

The platform owner/operator. The only **unscoped** role: every city, sub-city, customer and deal is in scope. Signs in to the portal at `/{locale}/admin`. Provisioned by another super admin (or seed).

Super Admin is deliberately **not** an operational actor on the brokerage workflow. It configures, oversees, overrides and supports; it does not run showings or capture agreements.

## 2. Access & scope

- **Surface:** portal only (`apps/portal`, `/admin/*`). No mobile surface.
- **Routes admitted:** everything under `/admin` (`route-rules.ts`). Routes **only** Super Admin may open: `/admin/geography`, `/admin/commission` (rules), `/admin/system-config` (+ boost packages, payment accounts), `/admin/intake/settings`.
- **Management group:** with `city_admin` and `subcity_admin` it forms the MGMT set that sees the Marketplace oversight section.
- **Assignment status:** cannot be blocked/revoked through the staff screen (`BLOCKABLE_ROLES` excludes `super_admin`).

## 3. Daily workflow

1. **Dashboard** (`/admin`) — org-wide metrics (`getDashboardMetrics`).
2. **Provision the hierarchy** — create cities and sub-cities, then create City Admins and SubCity Admins and assign them.
3. **Set the money rules** — commission rules (versioned), anti-leakage threshold, boost cap/packages/bank accounts, review City Admin commission-override proposals.
4. **Oversee** — requirements, offers, showings, listings, brokers, transactions; read audit logs and reports.
5. **Resolve exceptions** — reservation conflicts, disputes, variance exceptions, financial corrections, deals whose paper evidence is unreachable.
6. **Support** — close a deal on someone's behalf, act on behalf of the property side, reassign a requirement.

## 4. Feature list

### Organization
| Feature | Where | Notes |
|---|---|---|
| Cities & sub-cities: list / create / update / activate / deactivate / delete | `/admin/geography`, `/admin/geography/[cityId]` | `geography.ts`; **Super Admin only** |
| Staff accounts | `/admin/users/administrative`, `/admin/users/[profileId]` | May create `super_admin`, `city_admin`, `subcity_admin`, `tenant` (`CREATABLE_ROLES`). Cannot directly create finance/intake/advisor — City Admin does that |
| Tenant directory (incl. owner flag) | `/admin/users/tenants` | with City Admin |
| Edit profile, role, credentials; deactivate / reactivate / delete | `/admin/users/[profileId]` | credential changes need recent re-auth |
| Block / unblock / revoke staff | user detail | Applies to city_admin, city_finance, subcity_admin, local_broker, intake_agent, advisor. Super Admin may act on all; cannot act on self |
| Identity / ownership verification review | `/admin/users/[profileId]/verify` | `verifications.ts` |

### Marketplace oversight
| Feature | Where | Notes |
|---|---|---|
| Customers (360), Requirements, Offers, Showings, Schedule | `/admin/customers`, `/requirements`, `/offers`, `/showings`, `/schedule` | Read everything; write per matrix (below) |
| Listings: create, edit, approve/reject, publish, renew, boost/unboost, close/reopen, delete | `/admin/listings/**` | `listings.ts` |
| Listing map visibility | listing detail | `setListingMapVisibility` — super/city admin |
| **Reclassify all listings** (anti-leakage tier recompute after threshold change) | system action | `reclassifyAllListings` — **Super Admin only** |
| Brokers: list, create, tier, activate/deactivate, delete, compliance flag | `/admin/brokers/**` | |
| Broker applications | `/admin/brokers/requests` | approve (creates account) / reject with reason |
| Boost requests (owner bank-transfer queue) | `/admin/listings/boost-requests` | approve/reject; honours per-sub-city cap |
| Listing reports (user flags) | `/admin/listing-reports` | review/update status |
| Agreement codes: issue / allocate / void | `/admin/agreement-codes` | Super Admin and City Admin (own city) |
| Reservation conflicts / extend reserve | `/admin/reservation-conflicts` | tie-breaks |
| Disputes | `/admin/disputes` | resolve: `refunded_to_tenant`, `released_to_platform`, `split` |
| Lease contracts | `/admin/lease-contracts` | list, detail, renew |
| Lister verification (property-side chase) | `/admin/lister-verification` | |

### Customer workflow (support powers)
`super_admin` carries `✓` on most workflow rows — it can create customers, handle inquiries, qualify/activate/assign/reassign/pause/cancel requirements, book and assign showings, log activities, respond for the property side, resolve ghost offers. Treat these as **support access**, not daily work. Explicit limits:

| Action | Super Admin |
|---|---|
| Run a showing (start, OTP, complete, no-show, outcome) | **never** (D6 — cancel or reassign only) |
| Create / edit / sign / photo an Agreement | **never** (not a capturer) |
| Close a deal | ✓ **support** through the portal only (accepted 2026-10-08); mobile RPC admits only the designated closer |
| Draft / submit / respond for the *customer* side of an offer | – (only the owning advisor, or the customer) |
| Intake settings (SLA minutes, working hours) | ✓ — `/admin/intake/settings` |

### Finance (override level)
| Feature | Notes |
|---|---|
| `verifyDealManualOverride` | audited, reason required; for deals whose Agreement is legitimately unreachable. Never silent; recorded as `verified_via` |
| Approve / reject financial corrections | `approveAdjustment`, `rejectAdjustment` — **Super Admin only** |
| Approve variance exceptions | with City Admin |
| Approve payouts | `approvePayout` allows `city_finance` or `super_admin`; a payee can never approve their own payout |
| Commission rules (create/edit, versioned) | `/admin/commission/rules`; approve or reject City Admin proposals at `/admin/commission/proposals` |
| Reports | `/admin/reports/*` (listings, deals, commissions, leakage, fallback, requirements funnel, intake) |

### System
| Feature | Where | Notes |
|---|---|---|
| System configuration | `/admin/system-config` | anti-leakage threshold (ETB), company commission %, boost cap per sub-city, call-center phone/WhatsApp/Telegram, working hours, intake SLA minutes (bounded) — financial/global knobs are Super Admin only |
| Boost packages & bank accounts | `/admin/system-config/boost-packages`, `/payment-accounts` | |
| Audit logs | `/admin/audit` | unscoped; can filter by city |
| Legacy record resolver | `/admin/legacy/[table]/[id]` | `get_legacy_record` is Super Admin-only |
| Notifications, own settings | `/admin/notifications`, `/admin/settings` | |

## 5. What they cannot do

- Run a showing, capture or sign an Agreement, or act as customer-side offer party.
- Be blocked or revoked via the normal staff screen.
- Bypass the SQL state-machine guards: no status write outside `_transition_*`.
- Read private-bucket documents without a presigned URL.

## 6. Hand-offs

- **To City Admin / SubCity Admin:** geography and staff hierarchy they then run.
- **From City Admin:** commission-override proposals for review; variance exceptions.
- **From / to City Finance:** manual-override verifications and correction approvals.
- **From owners/brokers:** boost requests, listings pending verification (shared with scoped admins).

## 7. Source of truth

`packages/api/src/domain/permissions.ts`, `apps/portal/lib/route-rules.ts`, `sidebar-nav.ts`, `geography.ts`, `users.ts`, `role-assignment.ts`, `system-config.ts`, `commission-rules.ts`, `boost.ts`, `finance.ts`, `payouts.ts`, `listings.ts`.
