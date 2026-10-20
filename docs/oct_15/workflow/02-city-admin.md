# City Admin (`city_admin`)

## 1. Who they are

The operational head of one city. Provisions the city's staff, supervises sub-city operations, handles escalations and money exceptions, and proposes commission overrides. Signs in to the portal. Also a **showing executor of last resort** and a **designated-closer fallback**.

## 2. Access & scope

- **Scope:** exactly one city (`CityAdminProfile.assigned_city_id`). A City Admin with no city assignment gets `NO_CITY_ASSIGNMENT` on city-scoped finance pages and an empty commission-proposal list.
- **Surface:** portal only.
- **Management group:** sees the Marketplace oversight section and the Organization section.
- **Routes they cannot open:** `/admin/geography`, `/admin/commission` (rules), `/admin/system-config`, `/admin/payouts`, `/admin/finance/{verifications,adjustments,reconciliation}`, `/admin/intake`, `/admin/follow-ups`, `/admin/lister-verification`.
- **Assignment status:** a Super Admin may block/revoke them; a City Admin may block/revoke staff **inside their own city** (never themselves).

## 3. Daily workflow

1. **Dashboard** (`/admin`) — city metrics (`getCityAdminDashboard`).
2. **Staff** — create and maintain SubCity Admins, City Finance, Intake Agents and Advisors; review broker applications and tiers.
3. **Listings** — approve or reject listings pending verification; handle boost requests; map visibility.
4. **Escalations** — reassign requirements, cancel/assign showings, flag showing bypass, resolve reservation conflicts and disputes.
5. **Money oversight** — clear variance exceptions that hold a deal from verification; propose commission overrides; read finance and reports.
6. **Paper custody** — issue, allocate and void agreement codes for the city.

## 4. Feature list

### Organization
| Feature | Where | Notes |
|---|---|---|
| Create staff | `/admin/users/administrative` | May create `subcity_admin`, `city_finance`, `intake_agent`, `advisor`, `tenant` (`CREATABLE_ROLES`). Sub-city must be in their city; `city_finance`/`intake_agent` get a city assignment; `advisor` gets a sub-city in their city |
| Edit, deactivate, reactivate staff | `/admin/users/[profileId]` | |
| Block / unblock / revoke | user detail | Targets inside the city only: subcity admins, brokers, city finance, intake agents (any overlapping city), advisors |
| Tenant directory | `/admin/users/tenants` | |
| Identity / ownership verification | `/admin/users/[profileId]/verify` | |
| Brokers: create, list, detail, tier change, activate/deactivate, compliance flag, delete | `/admin/brokers/**` | Unlike SubCity Admin, **may change broker tier** |
| Broker applications: approve / reject | `/admin/brokers/requests` | approving creates the broker account (standard tier) |
| Broker integrity metrics | broker detail | variance rate, mismatch rate, dispute rate — queryable only; nothing auto-revokes |

### Marketplace oversight
| Feature | Where | Notes |
|---|---|---|
| Customers (360), requirements, offers, showings | `/admin/customers`, `/requirements`, `/offers`, `/showings` | read within city scope |
| Customer set-status (active/inactive/blocked) and **merge duplicates** | customer detail | City Admin and Super Admin only; merge is audited and irreversible |
| Requirement reassign | requirement detail | any advisor in scope; note required; conflict-checked |
| Requirement cancel | requirement detail | scope |
| Showing assign executor / cancel / flag bypass | showing detail | before the showing starts |
| Showing **execution** | partner/portal showing view | only when *assigned* as executor (pool of last resort) |
| Own calendar | `/admin/schedule` | `calendar.manage_own`; others' calendars are read |
| Listings: create/edit, approve/reject, publish, renew, close/reopen, delete, map visibility | `/admin/listings/**` | city scope |
| Boost requests: approve/reject | `/admin/listings/boost-requests` | respects per-sub-city cap |
| Listing reports | `/admin/listing-reports` | city scope |
| Reservation conflicts: resolve | `/admin/reservation-conflicts` | |
| Disputes: list, detail, create, resolve | `/admin/disputes` | city scope |
| Lease contracts | `/admin/lease-contracts` | list, detail, renew |
| Advisor workspace (read-only) | `/admin/advisor/**` | write actions inside keep their own gates |

### Agreement and deal
| Feature | Notes |
|---|---|
| Agreement codes: issue / allocate / void | own city (`agreement_code.*`); also may **hold** codes (custody) |
| Capture an Agreement | only when listed in `_agreement_capturers` for that offer; then `filled_by_id` only for edit and tenant signature |
| Owner signature / photo / bind code | `filled_by_id` **or** the designated closer |
| Close a deal | only as the **designated closer** (Premium Broker → SubCity Admin → City Admin cascade) |
| Approve variance exception | clears the §10 integrity hold (premium-broker close with unresolved tenant confirmation, or closing price >10% below accepted offer) so City Finance can verify |

### Finance (read and propose)
| Feature | Where | Notes |
|---|---|---|
| Commission queue (read) | `/admin/finance/commissions` | city-scoped |
| My ledger | `/admin/finance/my-ledger` | City Admin is a **payee** on verified deals |
| Commission override proposals | `/admin/commission/proposals` | **Only City Admin may create** a proposal (`proposeCommissionOverride`, city-scoped); Super Admin approves or rejects |
| Reports | `/admin/reports`, `/reports/requirements`, `/reports/intake` | funnel and team intake performance |
| Audit logs | `/admin/audit` | city scope |
| System config | `/admin/system-config` limited: only call-center phone, WhatsApp, Telegram (`canEditIntake`) | financial/global knobs are Super Admin |

## 5. What they cannot do

- Create cities/sub-cities, edit commission rules, or touch system financial settings.
- Verify deals, settle payouts, reconcile bank statements or approve corrections (City Finance / Super Admin).
- Handle inquiries or qualify requirements (Intake / Super Admin), or own a requirement (Advisor).
- Create customers or respond to offers for either party.
- Run a showing they are not assigned to; capture an Agreement unless a capturer.
- Act outside their city: scope is fail-closed.

## 6. Hand-offs

- **From SubCity Admins:** escalations, advisor changes beyond their sub-city.
- **To Super Admin:** commission-override proposals, anything needing platform-wide change.
- **To City Finance:** after clearing a variance exception, the deal returns to the finance verification queue.

## 7. Source of truth

`permissions.ts` (columns `city_admin`), `route-rules.ts`, `users.ts` (`CREATABLE_ROLES`), `role-assignment.ts`, `brokers.ts`, `broker-applications.ts`, `commission-rules.ts` (`proposeCommissionOverride`), `finance.ts` (`approveVarianceException`, `resolveFinanceScope`), `agreement-codes.ts`, `disputes.ts`, `reservations.ts`, `system-config.ts`.
