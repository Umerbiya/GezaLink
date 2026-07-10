# Web Portal Update Spec — All Actor Roles
### Actors: Super Admin · City Admin · City Finance · Call Center · Sub-City Admin
### Stack: Next.js 15 (App Router) portal, Supabase (Auth + Postgres + RLS + Realtime), Prisma, TypeScript, Decimal-safe ETB, cursor-paginated lists, sub-city denormalized for fast filtering.

This spec updates the existing portal to implement the complete High-Value managed marketplace workflow (Stages 1–11 of the source doc) plus platform-wide administration. It assumes the core schema (Listing, Broker, ContactAttempt, Lead, ShowingRequest, Deal, TransactionLedgerEntry, AuditLog, etc.) already exists from earlier phases and calls out schema deltas explicitly where new fields/tables are required.

The document is organized so each actor section can be handed to Claude Code as a discrete implementation phase in a single session, with git commits between them per your usual workflow.

---

## 0. Foundation

### 0.1 Role Model (RBAC)

```
SuperAdmin           — global scope, all cities
   └── CityAdmin     — scoped to N cities (usually 1)
         ├── CityFinance      — scoped to same city, financial-only permissions
         ├── CallCenter       — scoped to N cities (a call center agent may serve multiple)
         ├── SubCityAdmin     — scoped to a single sub_city within a city
         └── PremiumBroker    — scoped to their own listings within a sub_city
```

Roles are stored on `Profile.role` (existing enum). Multi-scope roles (CallCenter, CityAdmin serving multiple cities) use a `RoleAssignment` join table:

```prisma
model RoleAssignment {
  id         String   @id @default(uuid())
  profileId  String
  scope      RoleScope   // SUPERADMIN_GLOBAL | CITY | SUBCITY | BROKER_SELF
  cityId     String?     // required when scope = CITY
  subCityId  String?     // required when scope = SUBCITY
  status     AssignmentStatus @default(ACTIVE)  // ACTIVE | BLOCKED | REVOKED
  blockedAt  DateTime?
  blockedById String?    // who blocked this assignment (must be a superior in the hierarchy)
  blockReason String?
  createdAt  DateTime @default(now())

  @@index([profileId, status])
  @@index([cityId, scope])
  @@index([subCityId, scope])
}

enum RoleScope { SUPERADMIN_GLOBAL CITY SUBCITY BROKER_SELF }
enum AssignmentStatus { ACTIVE BLOCKED REVOKED }
```

**BLOCKED vs REVOKED distinction (important for the workflow):**
- `BLOCKED` — reversible, used for the doc's "blocked by city admin" fallback logic. The profile can still log in and view their history, but is **excluded from any new work assignment** (no new showings, no new deal-closure permission on new deals). Existing in-flight work continues per §6.3.
- `REVOKED` — irreversible administrative termination; the profile can no longer log in at all.

### 0.2 Route Guards

All portal routes live under `/app/(portal)/...`. A single middleware resolves the session and injects the current `RoleAssignment[]` into request context. Each route segment declares required roles + scope keys via a static `access.ts` file colocated with the page, e.g.:

```ts
// /app/(portal)/city/[cityId]/finance/access.ts
export default {
  roles: ['CITY_FINANCE'],
  scope: { key: 'cityId', from: 'params' },
  requireActive: true, // BLOCKED assignments cannot enter this route
};
```

Middleware returns 403 with a role-appropriate landing (Super Admin sees platform overview, City Finance sees "You no longer have access to this city" etc.) rather than a raw error.

### 0.3 Audit Log Usage

Every write operation performed through the portal creates an `AuditLog` row (existing append-only table). Reads are **not** logged by default, except for financially sensitive views (viewing a `Deal` detail, viewing an `Invoice`, viewing another user's commission history) which are logged with `action = READ_SENSITIVE`.

`AuditLog` is enforced append-only at the Postgres level (per your existing rule). This spec relies on that guarantee — no code path in this phase attempts to update or delete audit rows.

### 0.4 Realtime Channels

Supabase Realtime channels power live updates in queue-style screens (Call Center pending queue, Finance verification queue, SubCity Admin showings today). Channel naming convention:

```
role:{role}:city:{cityId}       — city-scoped events
role:{role}:subcity:{subCityId} — sub-city-scoped events
listing:{listingId}             — per-listing status changes (used by public app too)
deal:{dealId}                   — per-deal state transitions
```

Each channel subscribes to specific table changes filtered by scope on the server side; RLS ensures a client can only subscribe to channels they're entitled to.

### 0.5 Shared UI Skeleton

- Left sidebar navigation, role-aware — items are declared centrally and filtered by the current role's route entitlements.
- Top bar: city/sub-city scope switcher (only appears if the current profile has multiple scopes), notification bell, profile menu.
- All tabular pages use a shared `<DataTable>` primitive with cursor-based pagination, column sorting, saved filters, and CSV export where permitted.

---

## 1. Super Admin Portal

Scope: global. Purpose: platform configuration, city onboarding, oversight, cross-city reporting.

### 1.1 Dashboard

Cards:
- **Live platform KPIs** — total active listings, listings-published-today, active leads across all cities, deals-closed-this-month, GMV (sum of closing prices) MTD.
- **Cities health strip** — one row per city: active listings, active leads, deals MTD, unpaid commissions total, alerts (see below).
- **Alerts panel** — surfaces platform-level anomalies:
  - City with >72h of pending financial verifications
  - City with unpaid broker commissions older than a configurable SLA (default 14 days)
  - Cities where >20% of high-value ContactAttempts are expiring without conversion (call center under-performance signal)
  - Cities with a listing marked `Rented Outside Platform` after a completed Showing (potential leakage — critical alert)

Charts (all cursor-friendly, drill-down to filtered lists):
- GMV trend (last 90 days, per-city stacked)
- Deal-count trend
- Commission distribution split (Company / City / SubCity / Broker) YTD

### 1.2 City Management

CRUD on `City` (existing table). New city creation prompts:

- Name (unique)
- Country (default Ethiopia)
- Timezone (default `Africa/Addis_Ababa`)
- Initial anti-leakage threshold ETB (defaults to platform default)
- Initial commission rules (defaults to platform default, editable per city later)
- Call center assignment (which call center pool serves this city)

Edit view mirrors the create view. **Cities cannot be deleted** once any listing has been published in them — they can only be marked `INACTIVE`, which hides them from public and disables new listing publication while keeping historical records queryable.

Sub-city management is nested under each city:
- Add / rename / mark inactive
- Each sub-city has a canonical `slug` and a polygon (GeoJSON) used for the public-app map bounding-box filter and for future geofence dispatch
- Sub-cities cannot be deleted if listings reference them; renaming updates the display name but preserves history

### 1.3 System Configuration

Global platform config, versioned. Editing any value creates a new `SystemConfiguration` row (existing append-only table per your rules) rather than mutating in place, so historical calculations remain reproducible.

Fields:
- `anti_leakage_threshold_etb` (Decimal(15,2)) — platform default; can be overridden per-city
- Default commission rule set (see 1.4 for structure)
- OTP TTLs (register, login, password reset)
- ContactAttempt TTL (default 2 hours — matches the doc's Stage 2)
- Broker tier definitions (fee %, requirements to reach each tier)
- SLAs — financial verification target, commission settlement target
- Feature flags (e.g. enable/disable public map, enable/disable email auth)

**Threshold change scenarios:**
- Existing listings' `isHighValue` flag is **not** retroactively recomputed on threshold change (per public-app spec §0). Super Admin is shown a warning before saving a threshold change: "This will apply only to newly published or re-classified listings. Existing listings retain their current classification. Trigger 'Re-classify all listings' if you want to override this."
- A separate `Re-classify All Listings` action is available (destructive, requires confirm modal + password re-entry). It queues a background job that re-evaluates `isHighValue` for every published listing against the new threshold and emits a per-listing `AuditLog(action=RECLASSIFIED)` entry.

### 1.4 Commission Rules Management

Commission rules are structured as:

```prisma
model CommissionRule {
  id                 String   @id @default(uuid())
  cityId             String?  // null = platform default
  contractType       ContractType // RENTAL | SALE
  listingSource      ListingSource // OWNER | STANDARD_BROKER | VERIFIED_BROKER | PREMIUM_BROKER
  totalCommissionPct Decimal @db.Decimal(5,4)  // e.g. 0.0500 = 5%
  companyPct         Decimal @db.Decimal(5,4)  // share of totalCommission
  cityPct            Decimal @db.Decimal(5,4)
  subCityPct         Decimal @db.Decimal(5,4)
  brokerPct          Decimal @db.Decimal(5,4)
  effectiveFrom      DateTime
  effectiveTo        DateTime?
  createdBy          String
  createdAt          DateTime @default(now())

  @@unique([cityId, contractType, listingSource, effectiveFrom])
}
```

**Validation:** `companyPct + cityPct + subCityPct + brokerPct = 1.0000` exactly (Decimal comparison, not float). Super Admin sees a live sum indicator that turns red if the four don't sum to 100%.

**Historical integrity:** rules are versioned by `effectiveFrom`. A Deal always uses the rule that was `effectiveFrom <= deal.closedAt < effectiveTo`. Editing a rule creates a new version with the old one closed off at the same `effectiveFrom`; deals already Verified keep their frozen `commissionRuleId` reference (see §5 schema delta).

### 1.5 City Admin Management

Create / edit / block / revoke City Admin accounts. Each City Admin has one or more `RoleAssignment(scope=CITY)` rows.

Blocking a City Admin:
- Any in-flight deals they were personally involved in continue via the fallback chain in §6.3 (unlikely for City Admin since they don't do showings, but they may be pending on a `Reassign Fallback Showing` — see §4.5).
- Blocked City Admin can still log in and view historical data but sees a persistent banner "Your access has been blocked. Contact Super Admin." and every write action returns 403.
- Revoking is stricter: session invalidated across all devices immediately.

### 1.6 Broker Tier Management

Global view of brokers across all cities with filters (city, tier, status). Actions:
- Promote broker (Standard → Verified → Premium) with reason
- Demote (rare, requires reason)
- Global suspend (across all cities, for TOS violations)

Promotion to Premium requires a workflow: application → document verification → City Admin recommendation → Super Admin approval. This screen shows the pending promotion queue with the recommending City Admin's notes and attached verification documents.

### 1.7 Platform Reports

Report catalog (all cursor-paginated, exportable to CSV / XLSX using your existing `xlsx` skill on the server side):

- **Listings report**: filterable by city, sub-city, source, tier, status, date range. Columns: listing id, title, price, source, status, days-on-platform, was-high-value.
- **Leads funnel**: ContactAttempt → Lead → Qualified → Showing → Interested → Agreement → Verified. Conversion % between each step per city.
- **Deals report**: dealId, listing, closing price, contract type, commission distribution, verification date.
- **Commissions report**: by recipient (broker / sub-city / city / company), status (Unpaid / Payment Submitted / Paid), aging buckets (0-7d, 8-14d, 15-30d, 30d+).
- **Leakage indicators**: listings where a Showing occurred but the listing was later marked `Rented Outside Platform` — critical for spotting bypass attempts.
- **Call center performance**: attempts received / converted / expired, avg time-to-convert, per-agent breakdown.
- **Blocked-fallback impact**: how many showings this month were assigned via fallback (Premium blocked → SubCity, SubCity blocked → City Admin) — a systemic-health metric.

### 1.8 Audit Log Explorer

Global read-only view of the `AuditLog` table. Filters: actor, actor role, action, entity type, entity id, city, date range. Row detail shows the full `before/after` JSON diff when applicable. Restricted to Super Admin only.

### 1.9 Financial Reconciliation Oversight

Super Admin cannot alter financial records but can:
- View any `Deal` and its full `TransactionLedgerEntry` chain
- View any commission payment audit trail
- Initiate a **Reversal Request** — routes to City Finance as a pending action; Super Admin cannot self-approve

---

## 2. City Admin Portal

Scope: assigned city (or cities, rare). Purpose: complete operational management of one city, including sub-city ops, brokers, and city-level reporting.

### 2.1 Dashboard

City-scoped KPIs (same style as Super Admin's per-city strip, but expanded):
- Active listings by sub-city (heatmap on a city map)
- Active leads by stage (funnel)
- Deals closed this week / month
- Commissions payable (Unpaid to broker, Unpaid to sub-city — highlights aging)
- Blocked-user watchlist: who's currently BLOCKED and for how long

Alerts (city-scoped):
- Deal pending financial verification > SLA
- Showings scheduled today with no `Start Showing` yet (proactive nudge)
- Sub-city with zero availability slots in next 3 days (bottleneck signal)

### 2.2 Sub-City Management

CRUD on sub-cities within this city (subset of what Super Admin can do). Rename, mark inactive, edit polygon. Cannot create new sub-city (that's Super Admin only, since it affects platform geography).

### 2.3 Sub-City Admin Management

List all SubCity Admins in the city. Columns: name, sub-city assignment, status (Active / Blocked), showings-this-week, deals-this-month.

Actions per row:
- Create new SubCity Admin (invite by phone/email → OTP verify → profile setup)
- Reassign to a different sub-city
- **Block** — this is the doc's Stage 6 blocking mechanism:
  - Confirmation modal explains: "Blocked SubCity Admins will not receive new showing assignments. Existing showings and deals in progress will continue. New assignments to this sub-city will fall back to the City Admin (you). Reason is required and visible in audit log."
  - `RoleAssignment.status → BLOCKED`, `blockedById = current City Admin`, `blockedAt = now()`, reason captured
  - Realtime broadcast on `role:CallCenter:city:{cityId}` so any Call Center agent currently viewing a listing in that sub-city sees the availability calendar switch to the fallback owner (see §4.5)
- **Unblock** — reverses the block; audit-logged
- **Revoke** — terminal; requires higher-order confirm and password re-entry

**Edge: what if the SubCity Admin has a showing scheduled today when they're blocked?** That specific showing is **not** auto-reassigned (in-flight work is respected — see §6.3). City Admin sees a warning: "This user has 3 upcoming showings. They will still conduct these. New assignments will fall to you." City Admin can optionally click "Reassign upcoming showings to me" per showing, which triggers the standard reassignment flow (§4.5).

### 2.4 Premium Broker Management

Same structure as 2.3, for Premium Brokers.
- Block/unblock semantics identical: blocked Premium Broker's listings' contact/showing routing falls back to the SubCity Admin of the listing's sub-city (per source doc Stage 6 rules).
- Additional field: broker's independent contact info (phone, whatsapp, telegram) — used only for the public app's low-value contact zone if this broker also has low-value listings.
- City Admin can recommend a Standard/Verified broker for Premium promotion; recommendation feeds Super Admin queue (§1.6).

### 2.5 Standard & Verified Broker Management

Read-only list (with promote-to-Premium recommend action). Standard/Verified brokers do not participate in the managed workflow — their listings are low-value pass-through — so they cannot be "blocked" in the managed-workflow sense; they can only be globally suspended (which is a Super Admin action). City Admin can flag them for review.

### 2.6 Listings Oversight (City-Wide)

`<DataTable>` of every listing in the city with filters (sub-city, source, tier, status, price range, high-value or not). City Admin can:
- View any listing's full detail
- Toggle listing status manually in exceptional cases (Unavailable, Sold Outside Platform, Rented Outside Platform) — this is the same set of statuses the Call Center uses in Stage 5 Scenario A, but City Admin has an override capability. **Requires reason capture**, audit-logged.
- Cannot edit price or content — the owner/broker does that

### 2.7 Leads / Showings Oversight

Two tabs:
- **Leads** — all leads in city, filter by stage. Detail view shows full timeline (ContactAttempt → Lead → Qualified → Showing → Negotiation → Agreement).
- **Showings** — all upcoming and past. Filter by sub-city, assigned rep, status. Detail view shows verified-vs-unverified (Showing Code entered or not), start time, GPS, outcome.

City Admin cannot re-run stages, but can:
- Reassign an unstarted showing (e.g. if the rep is unreachable last-minute) via the fallback chain
- Cancel a showing (requires reason, notifies tenant via SMS)

### 2.8 Deals & Commission Oversight

All deals in the city. Filter by status (Pending Financial Verification / Verified / Fully Settled). Detail view shows:
- Deal Closure Form data (submitted by SubCity Admin or Premium Broker at Stage 9)
- Calculated commission distribution (read-only)
- Financial verification status
- Commission payment status per recipient with audit trail

City Admin **cannot verify payments or mark commissions paid** — those are strictly City Finance actions. City Admin can, however:
- Escalate a stuck deal (e.g. pending verification > SLA) — flags it in Finance's queue and notifies Super Admin

### 2.9 City Reports

Subset of Super Admin reports, scoped to this city. Additional city-specific reports:
- **Sub-city performance ranking** — deals, commissions, avg time-to-close per sub-city
- **Broker leaderboard** — Premium Brokers ranked by deals closed and commission earned
- **Fallback-usage report** — how many times each sub-city or broker's block caused a fallback (helps City Admin decide when to unblock)

### 2.10 City-Level Commission Rule Overrides

City Admin can propose overrides to the default commission rules for their city (subject to Super Admin approval — routes into Super Admin's approval queue). Cannot self-approve. Once approved, override becomes the effective rule for new deals in the city.

### 2.11 Blocking Semantics — The Critical Bit (Cross-Reference)

Consolidating the blocking rules from the source doc into one place:

```
Assignment chain for a High-Value listing at Stage 6 (Showing scheduling):

Try in order:
  1. Premium Broker of the listing
       if status != ACTIVE → skip
  2. SubCity Admin of listing.subCityId
       if status != ACTIVE → skip
  3. City Admin of listing.cityId
       if status != ACTIVE → skip (rare)
  4. Escalation banner in Call Center: "No available rep — contact Super Admin"

At each fallback, the Call Center sees the fallback owner's availability calendar,
not the blocked party's calendar. The system does not auto-schedule — the operator
still chooses a green slot, but from the fallback owner's calendar.
```

The same chain applies at Stage 9 (Deal Closure): if the Premium Broker who conducted the showing is now blocked, the deal-closure permission passes to the SubCity Admin; if they're also blocked, to the City Admin. In practice this is rare, but the code path must exist.

City Admin also has a **"Show me the block impact" preview** on the block-confirmation modal: it enumerates affected listings, upcoming showings, and pending deals so the City Admin makes the block with full visibility.

---

## 3. Sub-City Admin Portal

Scope: single sub-city. Purpose: operational execution — availability, showings, deal closure.

### 3.1 Dashboard

- Today's showings (chronological)
- This week's calendar snapshot
- Recent completed showings + outcomes
- Commission summary: unpaid amount, most recent payment received
- Notifications: new assignments, tenant confirmations, deal verifications

### 3.2 Availability Calendar

This is the calendar the Call Center consults at Stage 6.

**Data model:**
```prisma
model AvailabilitySlot {
  id           String   @id @default(uuid())
  profileId    String   // owner of the calendar (SubCity Admin, Premium Broker, or City Admin)
  startAt      DateTime
  endAt        DateTime
  status       SlotStatus  // AVAILABLE | SHOWING_SCHEDULED | PERSONAL | COMPANY_ACTIVITY
  showingId    String?     // set when status = SHOWING_SCHEDULED
  reason       String?     // free text for PERSONAL/COMPANY_ACTIVITY
  createdAt    DateTime @default(now())

  @@index([profileId, startAt])
}

enum SlotStatus { AVAILABLE SHOWING_SCHEDULED PERSONAL COMPANY_ACTIVITY }
```

Color mapping (per source doc):
- 🟢 Green — `AVAILABLE` — schedulable by Call Center
- 🔴 Red — `SHOWING_SCHEDULED` — locked to a specific `showingId`, not re-schedulable
- 🟡 Yellow — `PERSONAL` — user blocked; not schedulable
- 🔵 Blue — `COMPANY_ACTIVITY` — meeting/training; not schedulable

**Actions the SubCity Admin can perform on their own calendar:**
- Create a new AVAILABLE slot (drag on the calendar UI, or bulk-create via a recurring template — e.g. "Every Mon-Fri 09:00-12:00 & 14:00-17:00 available")
- Convert an AVAILABLE slot to PERSONAL (with optional reason) or COMPANY_ACTIVITY (with reason mandatory + optional link to a system-created company event)
- **Cannot** create or modify SHOWING_SCHEDULED slots — those are created by the Call Center at Stage 6. Attempting to delete or modify a red slot is blocked with: "This slot has an assigned showing. Contact the Call Center to reschedule or cancel."
- **Cannot** overlap slots. Server rejects any create/update that would produce a time collision on the same profileId.

**Cross-user visibility:** SubCity Admin can view (read-only) the Premium Brokers in their sub-city and the City Admin's calendar, useful for coordinating fallback showings. Cannot edit them.

**Editing a slot within N minutes of its start time** (default N=60, configurable) requires a confirmation and is audit-logged, since it may look like retroactive schedule manipulation.

### 3.3 Assigned Showings

List of showings assigned to this SubCity Admin. Filters: today / this week / past / by outcome. Each row → detail view (§3.4).

Realtime: when a new showing lands, a toast + sidebar badge increment fires via the `role:SubCityAdmin:subcity:{subCityId}` channel. Push notification via Expo Push + fallback SMS is fired server-side (per source doc Stage 6).

### 3.4 Conducting a Showing

Detail view of a single scheduled showing.

Fields displayed:
- Listing (with quick-view slide-in)
- Tenant name + phone (revealed only at this stage — never before, per anti-leakage)
- Scheduled time
- Address + map
- Notes from Call Center (from Lead qualification)

Action buttons (state machine):

```
[Scheduled]
   │
   ├── Start Showing (button visible starting 30 min before scheduled time)
   │      → captures start_time = now(), gps = navigator.geolocation, actor = current profile
   │      → transitions to [In Progress]
   │
   └── Cancel Showing (with reason)
          → transitions to [Cancelled]

[In Progress]
   │
   ├── Enter Showing Code
   │      → 6-digit code, must match the one sent to tenant via SMS at Stage 6
   │      → on 3 wrong entries: locked, can only proceed via "Tenant Did Not Attend"
   │      → on match: transitions to [Verified]
   │
   └── Tenant Did Not Attend
          → transitions to [Completed / Tenant Did Not Attend], no verification

[Verified]
   │
   └── Complete Showing → select outcome:
          - Interested → advances Lead to Negotiation
          - Not Interested → closes Lead, prompt to suggest similar listings
          - Needs Follow-up → keeps Lead open, sets a follow-up reminder
          - Owner Cancelled → flags for Call Center review
```

**GPS capture:** If the browser denies geolocation, the button still works but the record is flagged `gpsMissing=true`. City Admin's report surfaces the ratio of gpsMissing showings per rep — a spike may indicate the rep is falsifying attendance.

**Showing Code security:**
- Generated when Call Center creates the ShowingRequest at Stage 6
- Sent to tenant via SMS + shown in the tenant's app "My Requests" screen
- 6 digits, uniqueness scoped per showing (not globally unique — collisions across different showings are fine)
- Not re-sendable to the tenant more than 3 times to prevent SIM-swap abuse

### 3.5 Negotiation Management

Once a Lead is in Negotiation (Stage 8), the assigned SubCity Admin manages the state transitions:

- Negotiating → Offer Submitted (records offer amount)
- Offer Submitted → Counter Offer (records counter amount, updates offer log)
- Counter Offer ↔ Offer Submitted (can bounce, each recorded)
- Any state → Agreement Reached (unlocks Deal Closure Form §3.6)
- Any state → Closed (Not Interested / Owner Withdrew / Tenant Withdrew)

An `OfferLog` child table stores every offer/counter with timestamp, actor, and amount, so the negotiation history is fully auditable at the Deal level later.

### 3.6 Deal Closure Form (Stage 9)

Available only when the Lead status = Agreement Reached.

Form (matches source doc exactly, all fields required unless marked optional):

| Field | Type | Notes |
|---|---|---|
| Closing Price | Decimal(15,2) ETB | **Immutable after submission** — cannot be edited by anyone; only reversal creates a new Deal record |
| Contract Type | radio: Rental / Sale | Determines commission rule |
| Buyer/Tenant Name | text | Pre-filled from Lead, editable to catch corrections |
| Buyer/Tenant Phone | phone | Pre-filled from Lead |
| Payment Method | radio: Bank Transfer / Telebirr / Chapa / Cash | |
| Bank / Payment Transaction Reference | text | Cannot be blank; format hint per method |
| Supporting Documents | file upload (multiple) | Required set varies by contract type: Rental → signed lease + payment receipt; Sale → sale agreement + payment receipt |
| Remarks | textarea | Optional |

**Financial fields are not editable** — the source doc is explicit. The form shows a preview panel: "Estimated Total Commission: [computed] | Company: [x] | City: [y] | SubCity: [z] | Broker: [w]" so the closer sees what will be recorded, but every value is derived server-side using the effective `CommissionRule` at `now()`.

On submit:
- Server validates all required fields
- Server begins a single `$transaction` (per your project rule):
  1. Insert `Deal(status=PENDING_FINANCIAL_VERIFICATION, commissionRuleId=<effective>)`
  2. Insert `TransactionLedgerEntry` rows for each commission share (append-only, per your rule)
  3. Update Lead → `Closed / Agreement Reached / Deal Created`
  4. Insert `AuditLog(action=DEAL_CREATED)`
  5. Emit realtime event on `role:CityFinance:city:{cityId}` and `deal:{dealId}`
- On any failure, transaction rolls back and the form shows the error inline; nothing is partially committed

**Concurrent close-attempt scenario:** two users (e.g. the Premium Broker and the SubCity Admin both had permission, and both hit submit at the same time). Server holds a `SELECT ... FOR UPDATE` on the Lead row; second submitter gets a 409 with "This deal was just closed by [name]" and is routed to the Deal detail view.

**Blocked-user attempts to close:** if the user's `RoleAssignment.status` transitioned to BLOCKED between opening the form and submitting, the submit is rejected. The form shows: "You no longer have permission to close this deal. This deal has been reassigned to [fallback owner]." — the reassignment happens on the block event, not on the submission attempt.

### 3.7 Commission History

Real-time view (per source doc Stage 11) of every deal this SubCity Admin was involved in:

Columns: date, listing, closing price, total commission, **their commission amount**, invoice number, commission status (Unpaid / Payment Submitted / Paid), payment method, payment transaction reference, payment date.

Filter by status, date range, sub-city (if their sub-city ever changes — rare but possible).

Aging indicator: unpaid commissions show days-since-verified with color codes (green <7d, yellow 7-14d, red >14d). Escalate button (visible >14d) sends a notification to City Admin.

### 3.8 Listings in Their Sub-City

Read-only browse of every listing in their sub-city. Useful for recommending similar listings during a showing (Stage 5 Scenario A / Stage 7 outcome = Not Interested).

Quick-share: generate a public link to a listing and share via WhatsApp/SMS to the tenant.

---

## 4. Call Center Portal

Scope: one or more cities. Purpose: receive tenant calls, convert to Leads, qualify, verify availability, schedule showings.

### 4.1 Dashboard — Pending ContactAttempts Queue

The core screen. Table of every `ContactAttempt` where `status = PENDING` and `expiresAt > now()`, scoped to cities the agent serves.

Columns:
- Listing (image + title + sub-city)
- High-value indicator (should always be true — low-value never creates ContactAttempts, per the anti-leakage rule reiterated in the mobile app spec)
- Created at (with countdown to expiration — turns red at <30 min remaining)
- Anonymous tenant identifier (tenantProfileId → hashed short code shown; full identity only revealed after conversion, but if the agent is currently on a phone call with the tenant, they can enter the tenant's phone to match against a pending attempt — see 4.2)

Realtime: new ContactAttempts appear at the top of the queue live via `role:CallCenter:city:{cityId}` channel. Sound alert (togglable) on new arrival.

Sort default: created-at descending (newest first) — but with a toggle for "About to expire first" that flips to expiration-ascending, useful when many attempts are backing up.

**Expiration handling:** a background job (cron every 5 min) marks expired attempts as `EXPIRED` and, per source doc, deletes them from the queue (or moves them to a hidden archive for the leakage-analytics report §1.7). Realtime channel emits a removal event so the agent's queue updates without refresh.

### 4.2 ContactAttempt Detail — Convert to Lead

Agent opens a pending attempt. Screen shows:
- Full listing detail (photos, price, description, sub-city, listing source, assigned Premium Broker if any)
- Attempt metadata (created at, expires at, tenantProfileId)
- Big **Convert to Lead** button
- **Match by phone** input (used when the tenant is on the phone and the agent wants to find the right pending attempt): entering a phone number matches against `tenantProfileId → profile.phone` and highlights the row.

Clicking **Convert to Lead**:
- Server transaction:
  1. `ContactAttempt.status = CONVERTED`
  2. Insert `Lead(status=NEW, listingId, tenantProfileId, contactAttemptId)`
  3. Insert `AuditLog(action=LEAD_CREATED_FROM_ATTEMPT)`
- Navigates directly to the new Lead's detail view for qualification (§4.3)

Edge cases:
- Attempt already expired between page load and click → 410, prompt: "This request has expired. Recommend the tenant call again."
- Attempt already converted by another agent (concurrent) → 409, prompt shows who converted it.

### 4.3 Lead Qualification (Stage 4)

Form fields (matches source doc):
- Tenant Name (pre-filled from Profile, editable — tenants sometimes give a different name than their account name)
- Tenant Phone (pre-filled and read-only — this is the identity anchor)
- Desired Move-in Date (date picker)
- Number of Occupants (number)
- Budget Confirmation (checkbox: "Confirmed budget matches listing price")
- Additional Questions / Notes (textarea)

Save transitions Lead → `QUALIFIED`. This unlocks the availability verification step (§4.4).

Skippable? No — the doc treats qualification as mandatory. However, the operator can save partial data and come back; the Lead just stays in NEW until all required fields are filled and the Qualify button is clicked.

### 4.4 Property Availability Verification (Stage 5)

Once qualified, the agent contacts the listing owner/broker to confirm availability (this happens by phone outside the system; the portal captures the outcome).

UI: two big buttons — **Available (Proceed)** and **Unavailable (Handle & Close)**.

**Scenario A — Unavailable:**
- Modal opens with a required reason picker:
  - Already Rented
  - Already Sold
  - Owner Changed Mind
  - Price Changed (with new price field — if entered, listing is flagged for owner review, not auto-updated)
  - Temporarily Unavailable (return date optional)
- Corresponding listing status is set:
  - `RENTED_OUTSIDE_PLATFORM` (leakage indicator — triggers Super Admin alert §1.1 if a Showing had already occurred for this listing)
  - `SOLD_OUTSIDE_PLATFORM` (same leakage indicator)
  - `UNAVAILABLE` (soft state, can be re-enabled by owner)
  - `TEMPORARILY_CLOSED` (auto re-opens on the return date if provided)
- Lead is transitioned to `CLOSED / Property Unavailable`
- **Similar listings recommendation panel** slides in — Call Center agent picks 3-5 similar listings (same sub-city, similar price band, same contract type) and clicks "Send to Tenant". Server sends SMS/WhatsApp with public links; this is a courtesy outbound, does not create ContactAttempts for the alternative listings (the tenant must re-initiate for each).

**Scenario B — Available:**
- Transitions to `AVAILABILITY_CONFIRMED`, unlocks the Showing Scheduling screen (§4.5).

### 4.5 Showing Scheduling (Stage 6) — The Fallback Logic

Screen shows a week-view calendar side-by-side with the current Lead's info.

**Whose calendar?** Determined by the assignment chain (see §2.11):

```
1. If Listing.brokerId is set AND that broker is PREMIUM AND their RoleAssignment.status = ACTIVE
      → show Premium Broker's calendar
2. Else if SubCity Admin of Listing.subCityId has RoleAssignment.status = ACTIVE
      → show SubCity Admin's calendar
3. Else if City Admin of Listing.cityId has RoleAssignment.status = ACTIVE
      → show City Admin's calendar
4. Else
      → banner: "No available rep. Escalate to Super Admin." + escalate button
```

The header of the calendar always states clearly: **"Showing calendar of: [Name] · [Role]"** and, if a fallback is active, appends a chip: **"Fallback — [reason: e.g. Premium Broker blocked by City Admin]"** so the operator understands why the calendar changed.

Green slots are clickable. Yellow/Blue/Red are visible but not clickable (with tooltip on hover explaining why).

Clicking a green slot opens a confirm modal with slot details and a **Create Showing** button. On confirm:
- Server transaction:
  1. `AvailabilitySlot.status = SHOWING_SCHEDULED`, `showingId = new()`
  2. Insert `ShowingRequest(status=SCHEDULED, leadId, assignedProfileId=<calendar owner>, startAt, endAt, showingCode=<6-digit random>)`
  3. Update Lead → `SHOWING_SCHEDULED`
  4. Notification fan-out (Stage 6 of doc):
     - Assigned rep: push + in-app + SMS
     - Tenant: SMS + WhatsApp with appointment details + Showing Code
  5. `AuditLog(action=SHOWING_SCHEDULED)`

**Concurrency:** two agents scheduling into the same slot at once. Server holds `SELECT ... FOR UPDATE` on the `AvailabilitySlot`; loser gets 409 "That slot was just booked."

**Mid-schedule block scenario:** operator has the Premium Broker's calendar open, clicks a slot, and between page-load and confirm, the City Admin blocked the broker. Server checks the assignment chain at confirm time; if the calendar owner is no longer eligible, returns 410 with "Assignment changed — please re-open the schedule to see the new available calendar."

### 4.6 Lead Timeline

For any Lead the agent has worked (or any Lead if their role permits), a full timeline: ContactAttempt → Lead created → Qualified → Availability verified → Showing scheduled → Showing verified → Negotiation events → Deal created → Deal verified → Commissions paid.

Each timeline entry shows actor, timestamp, and (where relevant) reason. This is essentially a filtered view onto the Lead's `AuditLog` entries, styled as a story.

### 4.7 Similar Listing Recommendations

Standalone screen (also accessible from Scenario A modal). Given a listing id, returns candidate similars using:
- Same sub-city (primary filter)
- Price within ±20%
- Same contract type
- Same bedroom count ±1
- Sorted by recency

Agent picks and shares. All shares are logged so the leakage report can distinguish "tenant received an alternative before matching outside the platform" from "tenant matched outside without ever seeing an alternative."

### 4.8 Call Center Cannot

Explicit non-capabilities (for reviewer sanity):
- Cannot see high-value listings' owner/broker phone numbers in the UI (the anti-leakage rule holds for internal actors too — the agent calls the owner/broker through a click-to-call flow that routes via a masked number, not by displaying raw digits)
- Cannot close deals
- Cannot verify payments
- Cannot mark commissions paid
- Cannot block/unblock any user
- Cannot edit listings

---

## 5. City Finance Portal

Scope: assigned city. Purpose: Stage 10 (verify payment) and Stage 11 (settle commissions). Immutable, audit-heavy.

### 5.1 Pending Financial Verification Queue

Table of every Deal with `status = PENDING_FINANCIAL_VERIFICATION`, scoped to this city. Columns: submitted at, listing, closer (SubCity Admin or Premium Broker), closing price, contract type, payment method, transaction reference, docs count, aging.

Aging color codes: green <24h, yellow 24-72h, red >72h. Red rows also appear on the Super Admin dashboard alerts (§1.1).

Realtime updates via `role:CityFinance:city:{cityId}` channel — a new Deal appears live when a SubCity Admin submits Stage 9.

### 5.2 Deal Detail & Payment Verification (Stage 10)

Full read-only view of the submitted Deal Closure Form + attached documents (PDFs render inline, receipts as images). Side panel: computed commission distribution (read-only preview of what will be created on Verify).

Actions:

**Verify Payment** — the happy path.
- Confirmation modal: "By verifying, you attest the closing price and payment reference have been validated against bank records. This action is irreversible except through a Reversal Transaction."
- On confirm, server transaction:
  1. `Deal.status = VERIFIED`, `verifiedAt = now()`, `verifiedById = current profile`
  2. `Invoice` row created with `status = ACTIVE`, `invoiceNumber` from a per-city sequence
  3. `CommissionPayment` rows created:
     - Broker (if applicable) — status `UNPAID`
     - SubCity Ops — status `UNPAID`
     - City — status `RECEIVED` (per source doc — the city's share is recognized at verification, not paid out)
     - Company — status `RECEIVED` (same rationale)
  4. Notifications fan out: SubCity Admin (unpaid commission notice), Premium Broker (unpaid commission notice), tenant (invoice available)
  5. `AuditLog(action=DEAL_VERIFIED)`

**Reject / Request Correction** — the unhappy path (the doc doesn't explicitly define this, but it must exist).
- Reasons: closing price mismatch, transaction reference invalid, documents missing/illegible, payment not received in bank
- Reason + notes required
- Deal transitions to `VERIFICATION_REJECTED`, notifies the closer to fix and resubmit
- Resubmission by the SubCity Admin/Premium Broker creates a new version of the Deal Closure Form data, preserving the rejected version's snapshot for audit

**Request Reversal** — for already-Verified deals that turned out to be wrong (rare, e.g. bounced bank transfer discovered days later).
- Modal warns: "Reversal creates a compensating ledger entry. It does not delete history. Requires reason."
- Reversal cannot be self-approved by the same finance user who verified — routes to another City Finance member or (if this is the only one) to Super Admin (§1.9)

### 5.3 Commission Payment Initiation (Stage 11)

Two independent queues: **Broker Commissions Unpaid** and **SubCity Commissions Unpaid**.

Row detail → **Pay Commission** button.

Payment submission form (matches source doc, all required except Remarks):

| Field | Notes |
|---|---|
| Payment Method | Bank Transfer / Telebirr / Chapa / Cash |
| Payment Transaction Reference | mandatory — server enforces non-empty. **The system does not allow marked-as-paid without this** per the source doc. |
| Payment Date | mandatory, cannot be future-dated |
| Amount | prefilled from the CommissionPayment record, read-only |
| Recipient | prefilled, read-only |
| Remarks | optional |

Two-step confirmation:
1. Submit → status = `PAYMENT_SUBMITTED` (intermediate — allows a colleague to double-check, or the recipient to acknowledge)
2. Confirm Paid → status = `PAID`

The intermediate state exists so an accidental submit can be rolled back before it's finalized. Once PAID, the record is immutable and only reversible through the Reversal flow (§5.5).

Each transition writes to `CommissionPaymentAuditLog` (append-only child of AuditLog):
- Payment method
- Payment transaction reference
- Payment date
- Amount
- Paid by (finance user)
- Recipient
- Timestamp
- Optional remarks

### 5.4 Commission History & Audit Trail

Read-only browse of every commission payment in the city. Filters: recipient type (Broker / SubCity), status, date range. Detail view shows the full audit trail — every state transition with actor and timestamp.

Export to CSV/XLSX for external audit.

### 5.5 Reversal / Adjustment Handling

The doc is explicit: "Any correction must be performed through a separate adjustment or reversal transaction, preserving the complete financial audit history." This portal implements:

- **Adjustment** — a positive or negative commission entry linked to an existing Deal, used when the closing price was misrecorded or a rule was mis-applied. Requires City Finance member + Super Admin dual-approval. Creates a new `TransactionLedgerEntry` row; the original entry stays untouched.
- **Reversal** — undoes a Deal entirely (e.g. bank chargeback). Creates compensating ledger entries that zero out the original. Original entries stay. Requires Super Admin approval (§1.9).

### 5.6 Financial Reports

- Payments due (Unpaid, oldest first)
- Payments in progress (Payment Submitted)
- Paid this period
- Adjustments and reversals log
- Reconciliation report — compare Ledger sum to bank statements (CSV import + reconcile UI)

### 5.7 City Finance Cannot

- Cannot edit closing price or commission distribution
- Cannot close deals (only the SubCity Admin/Premium Broker can do that at Stage 9)
- Cannot verify their own reversal requests
- Cannot delete any financial record — everything is append-only
- Cannot see call center or listing-editing screens

---

## 6. Cross-Cutting Concerns

### 6.1 Notification Fan-Out Matrix

| Event | SubCity Admin | Premium Broker | Call Center | City Admin | City Finance | Super Admin | Tenant |
|---|---|---|---|---|---|---|---|
| ContactAttempt created | | | ✅ realtime + sound | | | | |
| Lead qualified | | | (self) | | | | |
| Showing scheduled | ✅ push+SMS+in-app | ✅ push+SMS+in-app | (self) | 📊 dashboard only | | | ✅ SMS + WhatsApp with code |
| Showing verified | (self) | (self) | 📊 | 📊 | | | ✅ in-app confirmation |
| Deal closed → Pending Verification | (self) | (self) | | ✅ in-app alert | ✅ realtime + queue | | |
| Deal verified | ✅ commission unpaid notice | ✅ commission unpaid notice | | 📊 | (self) | 📊 | ✅ invoice available |
| Commission payment submitted | ✅ in-app | ✅ in-app | | 📊 | (self) | | |
| Commission paid | ✅ in-app + SMS | ✅ in-app + SMS | | 📊 | (self) | 📊 | |
| Block applied | (impacted rep) push+in-app | (impacted rep) push+in-app | ✅ calendar refresh | (self) | | 📊 audit log | |
| Listing → Rented Outside Platform post-Showing | | | | 🚨 critical alert | | 🚨 critical alert | |

Legend: ✅ direct actionable notification · 📊 passive dashboard/alert update

### 6.2 In-Flight Work Continuity When a User Is Blocked

Reiterating the rule referenced in §2.3/§2.4/§3.6:

- **Not affected by block:** any ShowingRequest already assigned before the block; any Lead in Negotiation with this rep; any Deal in Pending Verification that this rep closed.
- **Affected by block:** new Showing assignments (rerouted per fallback chain); new deal-closure permissions on other Leads (rerouted); ability to create new listings if the rep is a Premium Broker.

The system does not force-cancel in-flight work because doing so would (a) strand tenants who already have scheduled appointments and (b) create a fresh integrity problem — half-completed deals with unclear ownership. The City Admin's block confirmation modal makes this trade-off explicit.

### 6.3 Sub-City Denormalization

Every table that participates in city/sub-city filtering (Listing, Lead, ShowingRequest, Deal, CommissionPayment, AuditLog) carries a `subCityId` and `cityId` denormalized column with a NOT NULL constraint on the tables where it applies. This preserves fast filtering under RLS and matches the existing project rule.

Renaming a sub-city does not renumber the ID — historical rows keep their reference and just show the new display name.

### 6.4 Immutable Records Enforcement

Postgres-level enforcement (per your existing project rule) on:
- `AuditLog` — INSERT-only trigger
- `TransactionLedgerEntry` — INSERT-only trigger
- `CommissionPaymentAuditLog` — INSERT-only trigger
- `Invoice.status` — cannot go backward from PAID / SETTLED to earlier states
- `Deal.closingPrice` — immutable after submission

RLS is not disabled to fix any of these — corrections are always compensating rows, never in-place edits.

### 6.5 RBAC Row-Level Security Sketch

Example policies (Supabase RLS):

```sql
-- SubCity Admin can only see showings assigned to them
CREATE POLICY sc_admin_own_showings ON showing_request
  FOR SELECT USING (
    assigned_profile_id = auth.uid()
  );

-- City Finance can only see deals in their city
CREATE POLICY finance_city_deals ON deal
  FOR SELECT USING (
    city_id IN (
      SELECT city_id FROM role_assignment
      WHERE profile_id = auth.uid()
        AND scope = 'CITY'
        AND status = 'ACTIVE'
    )
  );

-- Call Center can see contact attempts in cities they serve
CREATE POLICY cc_scope_attempts ON contact_attempt
  FOR SELECT USING (
    city_id IN (
      SELECT city_id FROM role_assignment
      WHERE profile_id = auth.uid()
        AND scope = 'CITY'
        AND status = 'ACTIVE'
    )
  );
```

Blocked (`status='BLOCKED'`) assignments deliberately do not grant SELECT to protected resources, but existing session tokens remain valid so the user can log in and see the "Blocked" landing.

### 6.6 i18n Readiness

All operator-facing strings pulled from i18n tables. Amharic and English at minimum for this phase's launch; per-user language preference stored on Profile.

Currency formatting always ETB, thousands-separated, no decimal for integer amounts (`ETB 1,250,000`) and two decimals when non-integer (`ETB 1,250,000.50`). Never `Number.prototype.toFixed` on a raw JS number sourced from Postgres Decimal — always the Decimal string formatter.

### 6.7 Session Handling

- All actor sessions are enforced 12-hour idle expiry with silent refresh
- Financial actions (Verify Payment, Confirm Paid, Reversal Approve) require password re-entry within the session even if the access token is fresh — reduces impact of a walked-away laptop
- All actor accounts require 2FA (SMS OTP) by default; Super Admin cannot disable it

---

## 7. Suggested Claude Code Phase Breakdown

Ordered so each session is self-contained and can be committed independently:

1. **Phase P1 — Foundation & RBAC.** `RoleAssignment` table, middleware, `access.ts` per-route pattern, blocked-landing UI, session/2FA policies.
2. **Phase P2 — Super Admin: City & Sub-city Management + System Configuration.** Includes the versioned SystemConfiguration and CommissionRule tables.
3. **Phase P3 — Super Admin: City Admin management + Broker tier management + Reclassify-all job.**
4. **Phase P4 — Super Admin: Reports catalog + Audit Log Explorer.**
5. **Phase P5 — City Admin portal end-to-end (Dashboard, Sub-city/SubCity Admin/Premium Broker management with block/unblock semantics, Listings/Leads/Showings/Deals oversight, City Reports).** Ship the block-impact preview modal in this phase.
6. **Phase P6 — SubCity Admin: Availability Calendar (data model + week-view UI + slot state machine + no-overlap validation).**
7. **Phase P7 — SubCity Admin: Assigned Showings + Conducting a Showing (Start Showing, Showing Code entry, outcomes) + Negotiation Management + Deal Closure Form.**
8. **Phase P8 — SubCity Admin: Commission History + Listings-in-my-sub-city browse.**
9. **Phase P9 — Call Center: Pending Queue + ContactAttempt Detail + Convert to Lead + Lead Qualification.** Realtime channel + expiration cron.
10. **Phase P10 — Call Center: Availability Verification (Scenario A/B) + Showing Scheduling with the full fallback chain + Similar Listing Recommendations.**
11. **Phase P11 — City Finance: Pending Financial Verification Queue + Verify/Reject Deal + Invoice generation + commission record creation.**
12. **Phase P12 — City Finance: Commission Payment initiation + Payment Submitted → Paid two-step + Commission History + Audit Trail.**
13. **Phase P13 — City Finance: Adjustment + Reversal flows (dual approval), Financial Reports, bank-statement reconciliation import.**
14. **Phase P14 — Cross-cutting: Notification fan-out matrix implementation (push + SMS + in-app + WhatsApp) + realtime channel subscriptions + In-flight work continuity tests.**
15. **Phase P15 — Hardening: RLS policies audit, immutable-record trigger audit, blocked-user integration tests across all portals, i18n table population.**

Commit after each phase. Recommend running the `Re-classify All Listings` background job (P3) only after P11 lands, so financial impact of any classification change is fully traceable.







