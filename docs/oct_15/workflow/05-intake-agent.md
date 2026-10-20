# Intake Agent (`intake_agent`)

## 1. Who they are

The front desk of the brokerage workflow (the successor to the retired call-center role). **Intake finds, identifies and qualifies.** Every inbound contact — an app tap, a Find Me form, a sent offer, a phone call, a WhatsApp/Telegram message, a walk-in — becomes an inquiry; the intake agent turns it into a named customer with a qualified requirement and hands it to an advisor. They also chase the property side (listers) and act for the property side when a ghosted offer needs resolution.

## 2. Access & scope

- **Scope:** the cities in `intake_city_assignments` (one or many). A customer captured mid-call with no city yet is reachable **only by whoever captured them** (placeless-customer fallback).
- **Surface:** portal only (`/admin/intake`, customers, requirements, follow-ups, lister verification, own performance).
- **Home page:** `/admin/intake` (the inbox *is* the dashboard). The org-wide dashboard is not in their navigation.
- **Routes admitted:** `/admin/intake` (not `/settings`), `/admin/customers`, `/admin/requirements`, `/admin/offers`, `/admin/activity`, `/admin/follow-ups`, `/admin/lister-verification`, `/admin/reports/intake` (own numbers only), `/admin/notifications`, `/admin/settings`.
- **Scope is applied inside the query**, never as a post-filter, so out-of-scope rows are never returned.

## 3. Daily workflow

```text
INBOX  (open inquiries  +  requirements in new / qualifying;  SLA is derived, not stored)
  │
  ├─ Inquiry
  │    ├─ identify the person → find-or-create CUSTOMER (one per person; contacts unique by kind+value)
  │    ├─ link to a requirement (auto-attached by purpose, or move/merge by hand)
  │    └─ or mark UNREACHABLE / SPAM   (dial taps also expire by cron)
  │
  └─ Requirement (new → qualifying)
       ├─ capture name, purpose, property type, area, budget, dates  (name is required before active)
       ├─ shortlist listings, log calls/notes, schedule follow-ups
       └─ ACTIVATE → advisor assigned automatically (continuity → sub-city → city → platform-wide, least load)
                    if no active advisor exists the requirement stays `new`, shown as "no advisor available"
```

SLA = created time + `intake_sla_minutes` (default 1440) within working hours. Nothing writes a "breached" flag.

## 4. Feature list

### Inquiries
| Feature | Rule |
|---|---|
| Inbox & dashboard (`/admin/intake`) | open inquiries + new/qualifying requirements, filtered to assigned cities, with derived SLA state |
| Inquiry detail (`/admin/intake/inquiries/[id]`) | contact value, channel, message, listing, consent timestamp |
| Log a staff-originated inquiry (phone, WhatsApp, Telegram, walk-in) | `logInboundInquiry`; follows the same customer → requirement → inquiry chain |
| **Link** inquiry to a requirement | `inquiry.handle` — scope |
| Mark **unreachable** / **spam** | scope |

### Customers
| Feature | Rule |
|---|---|
| Find / create customer | `customer.create`, `customer.find` — scope; advisory-locked, 20 parallel calls → one customer |
| Customer 360 (`/admin/customers/[id]`) | read in scope |
| Update name, contacts, preferences | scope |
| Set status / merge duplicates | **not allowed** (City Admin / Super Admin) |

### Requirements
| Feature | Rule |
|---|---|
| Create requirement | scope; for a customer not yet owned by an advisor |
| Update criteria | only while `new` / `qualifying` |
| **Qualify / activate / assign (initial advisor)** | scope; activation needs advisor, purpose and customer name |
| Cancel | only while `new` / `qualifying`, with close reason (`other` needs a note) |
| **Merge** requirements / **move a listing** between requirements | only while `new` / `qualifying`; both audited; corrects auto-attach mistakes |
| **Reassign** | **only if the current advisor is blocked or revoked** (`requirement.reassign`: scope-if-advisor-inactive); note required |
| Shortlist write | only while `new` / `qualifying` |
| Pause / resume | – (the owning advisor) |

### Activities and follow-ups
| Feature | Rule |
|---|---|
| Log activity (`call` with disposition, `message`, `note`, `owner_outreach`) | append-only; staff-only body |
| Schedule follow-up | scope |
| Complete follow-up | only if **assignee** |
| Follow-ups page (`/admin/follow-ups`) | personal worklist |

### Showings
| Feature | Rule |
|---|---|
| Book a showing | scope; direct-tier self-booking does not exist |
| Assign executor (before start) | from `_executor_candidates`: requirement's advisor, listing's premium broker, sub-city SubCity Admin, city's City Admin, or cover advisor |
| Reschedule, cancel | scope |
| Start / OTP / complete / no-show / outcome | **never** — intake is not an executor |

### Offers (property-side on behalf, ghost handling)
| Feature | Rule |
|---|---|
| Respond for the **property side**, on behalf | only with a **recorded consent call** (`on_behalf_actions`) |
| Ghost call / resolve off-platform | `offer.ghost_call`, `offer.resolve_off_platform` — scope; ghost ladder: SMS reminder at 12 h idle → `ghost_at` at 48 h → expire after 3 logged call attempts or 5 days |
| Customer-side draft/submit/respond | – (advisor or the customer) |

### Property-side chase
| Feature | Where | Rule |
|---|---|---|
| Lister verification queue | `/admin/lister-verification` | logs attempts and resolves tasks; shared with advisors (advisor sees only own tasks) |
| Resolve lister task | `lister_task.resolve` — scope | |
| Extend reservation | `reservation.extend` — scope | |

### Reporting
- **My Performance** (`/admin/reports/intake`) — self-scoped numbers; teams compare under City Admin/Super Admin's "Intake Performance".

## 5. What they cannot do

- Own a requirement after assignment, or read a requirement outside their cities.
- Run a showing, draft or submit an offer for the customer, or touch the paper Agreement (never a capturer).
- Close deals, verify finance, manage users or listings.
- Change intake SLA or working hours (Super Admin, `/admin/intake/settings`).
- Merge or block customers.

## 6. Hand-offs

- **To Advisor:** an activated requirement (ownership moves to `current_advisor_id`; intake keeps read access in scope).
- **From Tenant/guest:** inquiries (app Contact, Find Me, send offer) and walk-ins.
- **To City Admin / Super Admin:** customer merges, blocks, and anything intake's narrow reassign rule forbids.

## 7. Source of truth

`domain/intake-queues.ts`, `domain/inquiries.ts`, `domain/requirements.ts`, `domain/assignment.ts`, `permissions.ts` (column `intake_agent`), `route-rules.ts`, `lister-verification.ts`, `intake-settings.ts`.
