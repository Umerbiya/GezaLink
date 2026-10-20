# SubCity Admin (`subcity_admin`)

## 1. Who they are

The field manager for one sub-city. Runs the people and properties on the ground: provisions and disciplines **advisors**, onboards and manages **brokers**, approves listings, delegates and covers showings, finalizes deals as the **second link in the designated-closer cascade**, and resolves local disputes and reservation tie-breaks. Earns a share of verified deals (payee).

## 2. Access & scope

- **Scope:** exactly one sub-city (`SubCityAdminProfile.assigned_sub_city_id`). Every by-id action re-checks the target (`ensureTargetInScope`) so a SubCity Admin can never touch a profile outside their sub-city.
- **Surfaces:**
  - **Portal** (`/admin/*`) — main surface.
  - **partner-app** — the tab bar recognises `subcity_admin`: broker-only tabs are hidden and **Schedule** is shown, so they can run showings they are assigned.
- **Routes they cannot open:** `/admin/geography`, `/admin/commission/*`, `/admin/system-config`, `/admin/users/tenants`, `/admin/agreement-codes`, `/admin/audit`, `/admin/disputes` (City Admin/Super only — see "Disputes" below), `/admin/payouts`, `/admin/intake`, `/admin/follow-ups`, `/admin/reports/*`, `/admin/lister-verification`.
- **Assignment status:** a City Admin or Super Admin may block/revoke them.

## 3. Daily workflow

1. **Dashboard** — sub-city overview.
2. **Review** broker-submitted listings (`pending_verification`) and new broker applications.
3. **Cover the field** — assign or take showings when an advisor needs a delegate; manage own calendar.
4. **Supervise advisors** — provision new ones, reassign a requirement when an advisor is blocked/revoked/unavailable, discipline when needed.
5. **Close** deals where they are the designated closer; handle reservation extensions/conflicts and local disputes.
6. **Read** own ledger and lease contracts.

## 4. Feature list

### People
| Feature | Where | Notes |
|---|---|---|
| Create advisors | `/admin/users/administrative` (labelled **Advisors** for this role) | The *only* role this actor may create (`CREATABLE_ROLES.subcity_admin = ['advisor']`), always in their own sub-city |
| Edit, deactivate, reactivate, delete advisor | `/admin/users/[profileId]` | own-sub-city advisors only |
| Block / unblock / revoke advisor | user detail | blocked = read-only, revoked = hard block; cannot target themselves or anyone but advisors |
| Brokers: list, create, detail, activate/deactivate, compliance flag | `/admin/brokers/**` | list is sub-city scoped; new brokers are assigned to this sub-city and this admin as managing admin |
| **Change broker tier** | – | **Not allowed** (`FORBIDDEN: SubCity Admins cannot upgrade broker tiers`; the function blocks every tier change from this role) |
| Broker applications: approve / reject | `/admin/brokers/requests` | sub-city scoped |

### Listings
| Feature | Where | Notes |
|---|---|---|
| Create / edit listings (sourcing) | `/admin/listings/new`, `/[id]/edit` | assigned to a broker whose tier matches the listing source; sub-city constrained to their own |
| Approve / reject `pending_verification` listings | `/admin/listings` | **Standard-tier** broker listings land here; verified and premium broker listings auto-approve |
| Close / reopen, boost / unboost | listing detail | boost obeys the per-sub-city cap |
| Boost requests: review | `/admin/listings/boost-requests` | sub-city scoped |
| Listing reports (user flags) | `/admin/listing-reports` | sub-city scoped |
| Ownership / identity verification | `/admin/users/[profileId]/verify` | |

### Customer workflow
| Action | Allowed | Rule |
|---|---|---|
| Read customer 360, requirement, offer, showing | ✓ | scope = sub-city |
| Reassign a requirement | ✓ | only requirements whose **current advisor belongs to their sub-city**; note required |
| Cancel a requirement | ✓ | scope |
| Assign showing executor / cancel showing / flag bypass | ✓ | before the showing starts; scope = listing's sub-city |
| Extend a reservation (72 h hard reserve, one extension) | ✓ | scope |
| Resolve reservation conflicts | ✓ | |
| Respond for the **property side** of an offer, on behalf | ✓ | needs a recorded consent call |
| Report offer fall-through | ✓ | scope |
| Create customers, qualify requirements, handle inquiries | – | Intake / Advisor |

### Showings
- **Eligible executor** for showings in their sub-city (`_executor_candidates`; the SubCity Admin is the second default delegate: Premium Broker → **SubCity Admin** → City Admin).
- When *assigned*: start (OTP + soft geofence), complete, mark no-show, record outcome. `super_admin` can never do this; assignment is the only authority.
- Manages own calendar (`calendar.manage_own`) at `/admin/schedule`.

### Agreement and deal
| Feature | Notes |
|---|---|
| Hold agreement codes | custody allowed; cannot issue/allocate/void (City Admin/Super) |
| Capture an Agreement | only if in `_agreement_capturers` for that offer (e.g. executor of the completed showing, or the listing's designated closer) |
| Owner signature, photo + bind code | as `filled_by_id` **or** designated closer |
| **Close the deal** | when they are the designated closer (no Premium Broker on the listing) — confirms the bound code serial |

### Money and records
| Feature | Where | Notes |
|---|---|---|
| Transactions (read) | `/admin/transactions` | scope |
| Finance pages open to them | `/admin/finance/commissions`, `/admin/finance/my-ledger` | read; **payee** share of verified deals |
| Lease contracts | `/admin/lease-contracts` | list, detail, documents |
| Disputes | resolve dispute (and create) | `resolveDispute` allows SubCity Admin **only for listings in their own sub-city**. Note: the `/admin/disputes` pages are route-gated to City Admin/Super Admin, so a SubCity Admin reaches disputes through the showing/transaction context, not the list |
| Advisor workspace | `/admin/advisor/**` | read-only |
| Notifications, own settings | `/admin/notifications`, `/admin/settings` | |

## 5. What they cannot do

- Change a broker's tier, create any role except advisor, or touch anything outside their sub-city.
- Create geography, edit commission rules or system config, issue/void codes.
- Verify deals, approve or settle payouts, approve variance exceptions (City Admin and above).
- Act for the customer side of an offer, or run a showing they are not assigned to.

## 6. Hand-offs

- **From Standard-tier brokers:** listings for approval.
- **From Advisors:** executor delegation requests; blocked-advisor reassignments.
- **To City Admin:** tier changes, variance exceptions, anything outside the sub-city.
- **To City Finance:** a closed deal goes into the finance verification queue.

## 7. Source of truth

`permissions.ts` (column `subcity_admin`), `route-rules.ts`, `users.ts` (`CREATABLE_ROLES`, `ensureTargetInScope`), `role-assignment.ts`, `brokers.ts`, `broker-applications.ts`, `listings.ts`, `disputes.ts`, `reservations.ts`, `partner-app/src/app/(tabs)/_layout.tsx`.
