# Advisor (`advisor`)

## 1. Who they are

The named staff member who **represents the customer** on a requirement. The requirement's `current_advisor_id` is the only ownership field in the system, and the advisor is that owner. They work the shortlist, arrange and (optionally) run showings, negotiate for the customer, and — as a *capturer* — witness and record the paper Agreement. They **never** act for the property side and **never** close a deal. Advisors earn no per-deal commission.

## 2. Access & scope

- **Scope:** one sub-city (`AdvisorProfile.assigned_sub_city_id`), plus every requirement they currently own. For executor *cover*, scope widens to the whole city of their sub-city.
- **Provisioned by:** City Admin (anywhere in the city) or SubCity Admin (own sub-city). Blocked/revoked by the same hierarchy.
- **Surface:** portal only. Home page `/admin/advisor`.
- **Routes admitted:** `/admin/advisor/**` (dashboard, `/reports`, `/deals`), `/admin/requirements`, `/admin/customers`, `/admin/offers`, `/admin/showings`, `/admin/schedule` (own calendar), `/admin/follow-ups`, `/admin/activity`, `/admin/lister-verification` (own tasks only), `/admin/agreements`, `/admin/notifications`, `/admin/settings`.
- **After reassignment** a previous advisor has **no** access; their past actions remain in history for the new advisor and admins. There is no self-reassign.
- **Assignment status:** `blocked` = read-only; `revoked` = no portal entry. Reassignment of their requirements is then done by intake, SubCity Admin or City Admin.

## 3. Daily workflow

```text
Requirement arrives (activated by intake → auto-assigned)
  1. Read customer 360 + requirement; call the customer → log a `call` activity (disposition required)
  2. Refine criteria; build / curate the SHORTLIST (suggested → interested / rejected / unavailable)
  3. SHOWINGS: book; choose executor (self, or delegate: premium broker / SubCity Admin / City Admin / cover advisor)
       – run it yourself only if you are the assigned executor (OTP, soft geofence start, complete / no-show / outcome)
  4. OFFERS: draft for the customer → customer confirms in the app (or you submit with recorded verbal consent)
       – nudge the owner, log owner outreach; never respond for the owner
       – ghost offers (customer side): call, log attempts, resolve
  5. Accepted offer → AGREEMENT: capture (draft, tenant signature witnessed, owner signature, photo + bind serial)
  6. The designated closer closes the deal; City Finance verifies; requirement becomes fulfilled
  Expiry: active/paused with no activity for 60 days → expired (warning in the last 7 days)
```

## 4. Feature list

### Dashboard & queues (`/admin/advisor`)
`getAdvisorDashboard` / `getMyRequirements`. Cards: live requirements (counted by *next action*), paused, showings I am **conducting** (executor = me, any requirement, today or started), showings **delegated** (on my requirements, someone else runs them), offers needing my action, follow-ups due or overdue. Lists: requirements that need a person (most urgent first; `monitoring` ones are counted but not listed), the two showing lists, and offers needing action. **Performance** (`/admin/advisor/reports`) and **Deals** (`/admin/advisor/deals`, read-only, limited to the advisor's own fulfilled/closing deals).

### Customers
| Action | Rule |
|---|---|
| Customer 360 read | any customer with a requirement they **currently own**. The 360 is customer-level: it shows a colleague's requirements, offers, showings and activity notes for the same person (accepted 2026-10-08, F4) — but `requirement.read` on the colleague's requirement stays denied |
| Update customer | own customers |
| Create customer / requirement | for a requirement they own; the new requirement becomes theirs |

### Requirements
| Action | Rule |
|---|---|
| Update criteria | owner, while `active` / `paused` |
| Pause / resume | owner |
| Cancel | owner (close reason; `other` needs a note) |
| Merge / move listing | owner of **both** sides |
| Shortlist write | owner |
| Qualify / activate / assign / reassign | **no** (intake; SubCity/City Admin) |

### Activities & follow-ups
Log activity and schedule follow-ups on owned requirements; complete follow-ups they are assigned. Follow-ups move to the new advisor on reassignment.

### Showings
| Action | Rule |
|---|---|
| Book, assign executor (before start), reschedule, cancel | owner |
| **Be assigned as executor** | own requirement, or **cover advisor** for any listing in their city |
| Start, verify OTP, complete, no-show, outcome | **only when assigned executor** |
| Own calendar | `calendar.manage_own` (`/admin/schedule`) |
| Outcome effect | never changes requirement status; `not_interested` only marks the shortlist row |

### Offers (customer side only)
| Action | Rule |
|---|---|
| `offer.draft` | owner; becomes `submitted` when the customer confirms in-app |
| Submit / counter / accept / reject / withdraw **on behalf** | owner, with a **recorded verbal consent** (`on_behalf_actions`) |
| Outreach log / nudge | owner |
| Ghost call / resolve off-platform | owner, customer-side ghosts only |
| Report fall-through | owner |
| Property-side respond | **never** (D4 — conflict of interest; veto outranks any other column) |
| Customer must be registered | `customer_not_registered` for phone-only customers (deliberate limit) |

### Agreement and deal
| Action | Rule |
|---|---|
| Hold agreement codes | ✓ (custody; allocated by City Admin / Super Admin) |
| Capture (create Agreement) | capturer: owner of the offer's requirement, or executor of the completed showing; becomes `filled_by_id` |
| Edit, tenant signature | `filled_by_id` only |
| Owner signature, photo + bind serial | `filled_by_id` (the serial must be allocated to them) |
| **Close deal** | **never** |
| Admin screens | `/admin/agreements`, `/admin/agreements/new`, `/admin/agreements/[id]` |

### Property-side tasks
`lister_task.resolve` on the advisor's own requirement's tasks (`/admin/lister-verification`, row-scoped to their own).

## 5. What they cannot do

- Respond to an offer for the owner/broker, close a deal, or earn commission.
- Reassign themselves, read another advisor's requirement, or touch cities/sub-cities outside scope (other than cover execution).
- Qualify or activate requirements, handle inquiries, merge/block customers.
- Run a showing they are not assigned to.

## 6. Hand-offs

- **From Intake:** activated requirements. **From Tenant:** confirmations, counters, cancels.
- **To executors:** delegated showings (Premium Broker, SubCity Admin, City Admin, cover advisor) — ownership never moves.
- **To the designated closer:** an accepted offer with a photographed, code-bound Agreement.
- **To City Finance:** nothing directly; the closer's deal enters verification.

## 7. Source of truth

`domain/advisor-queues.ts`, `domain/requirements.ts`, `domain/offers.ts`, `domain/showings.ts`, `domain/agreement-capture.ts`, `domain/follow-ups.ts`, `domain/shortlist.ts`, `permissions.ts` (column `advisor`), `route-rules.ts`, `advisor-deals.ts`.
