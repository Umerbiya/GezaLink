You have **Low-Value Transactions (Open Marketplace)** and **High-Value Transactions (Managed Marketplace)**.

The threshold determines which workflow is used.

---

# Property Contact Workflow

## 1. Low-Value Properties (Price < `anti_leakage_threshold_etb`)

### Philosophy

For inexpensive rentals, the commission is relatively small. Adding friction (call center, lead capture, scheduling, approval) hurts conversion more than it prevents leakage.

The platform should prioritize **speed** over control.

---

## Workflow

```text
Tenant opens Listing

↓

Listing Price < Threshold

↓

System identifies listing type

├── Owner Listing
│
├── Standard Broker
│
├── Verified Broker
│
└── Premium Broker
```

---

### Owner Listing

```text
Tenant clicks

Call

↓

Native Dialer Opens

↓

Owner Phone Number

Tenant clicks

WhatsApp

↓

Owner WhatsApp Opens

Tenant clicks

Telegram

↓

Owner Telegram Opens
```

No platform interaction occurs.

No ContactAttempt.

No Lead.

No Call Center.

No Showing Request.

No Commission Tracking.

If the deal succeeds, the platform assumes it happened completely outside the managed workflow.

The listing should display

> **No Platform Commission**

This informs both parties that the transaction is entirely their responsibility.

---

### Broker Listing

The same workflow applies.

```text
Tenant

↓

Call

↓

Broker

or

WhatsApp

↓

Broker

or

Telegram

↓

Broker
```

Again

* No ContactAttempt
* No Lead
* No Scheduling
* No Company Involvement

The broker independently manages:

* Availability
* Showing
* Negotiation
* Closing

The platform acts purely as a marketplace.

---

# High-Value Properties (Price ≥ `anti_leakage_threshold_etb`)

## Philosophy

High-value properties generate meaningful commission revenue and carry greater legal and financial risk.

Every transaction must therefore pass through the company's managed workflow.

Direct contact information is never exposed until explicitly approved by the platform.

---

# Stage 1. Tenant Contact

Tenant views property.

```text
Price >= Threshold

↓

Phone Number Hidden

↓

WhatsApp Hidden

↓

Telegram Hidden

↓

Only one button appears

"Call GezaLink"
```

Every managed property uses the company contact center.

---

# Stage 2. Contact Attempt

Tenant taps

Call

Immediately

```text
Create ContactAttempt

status = Pending

listing_id

created_at

expires_at = +2 hours
```

The application launches the native dialer.

No Lead exists yet.

No Showing exists.

No Broker notification exists.

---

# Stage 3. Call Center Receives Call

If the customer never calls,

the ContactAttempt expires after two hours.

```text
Pending

↓

Expired

↓

Deleted automatically
```

No Lead is ever created.

---

If the customer successfully reaches the call center,

the operator opens the pending ContactAttempt.

The operator clicks

> Convert to Lead

The system

```text
ContactAttempt

↓

Lead

↓

ContactAttempt Status

Converted
```

Only now does the Lead officially exist.

---

# Stage 4. Lead Qualification

The call center gathers the minimum information required.

Examples

* Tenant name
* Phone number
* Desired move-in date
* Number of occupants
* Budget confirmation
* Questions

The operator updates the Lead.

Status

```text
New

↓

Qualified
```

---

# Stage 5. Property Availability Verification

The property must never be assumed to be available.

The call center immediately contacts

* Premium Broker

or

* SubCity Operations

or

* Direct Owner

depending on listing source.

The operator asks

> Is the property still available?

---

## Scenario A

Property unavailable.

Examples

* Already rented
* Already sold
* Owner changed mind
* Price changed
* Temporarily unavailable

The listing is updated.

Possible statuses

```text
Unavailable

Sold Outside Platform

Rented Outside Platform

Temporarily Closed
```

The call center updates the listing status to rented or sold and closes the lead.

The call center immediately recommends similar properties.

---

## Scenario B

Property available.

Proceed.

---

# Stage 6. Showing Scheduling

The platform never asks

> "When are you free?"

Instead,

every Premium Broker and every SubCity Operations team maintains an availability calendar.

if Premium broker or subcity admin blocked by city admin: call center can not schedule a showing for them rather:
if Premium get blocked by city admin: the system show the listing subcity admin schedule and assign showing for the subcity admin.
if subcity admin get blocked by city admin: the system show the city admin schedule and assign showing for the city admin.

🟢 Green	Available	Free time slot ready for showing assignment can Schedule ✅ Yes
🔴 Red	Showing Scheduled	A property viewing has already been assigned can Schedule ❌ No
🟡 Yellow	Personal Time	User blocked the time for personal reasons can Schedule ❌ No
🔵 Blue	Company Activity	Meeting, training, weekly learning, company event can Schedule ❌ No
Example

```text
The operator opens the broker's calendar.

July 10

06:00-09:00

🟢 Available

09:00-12:00

🔴 Showing Scheduled

14:00-17:00

🟢 Available

17:00-20:00

🟡 Personal Time

The operator clicks

14:00-17:00

Then

Create Showing

The slot immediately becomes

14:00-17:00

🔴 Showing Scheduled
```

The operator selects an available slot.

The system creates

```text
ShowingRequest

Status

🔴 Showing Scheduled
```

The assigned representative receives

* Push notification
* SMS
* In-app notification

The tenant receives

* SMS
* Appointment details

---

# Stage 7. Showing

Stage 7 turns a scheduled appointment into a verified, auditable event. It is a
strict **forward-only** state machine — a showing moves one step at a time and can
never skip a step or move backward — so no visit can be faked:

```text
Scheduled ──► In Progress ──► Verified ──► Completed
                   │                          ▲
                   ├────────► Did Not Attend ──┘   (no-show, code never verified)
                   └────────► Owner Cancelled ─┘   (calendar slot freed)
```

**Who can act.** Only the *assigned representative* (the `assigned_rep` set in
Stage 6 — Premium Broker, SubCity Admin, or City-Admin fallback) may start,
verify, or complete the showing. Everyone else is read-only.

---

## 7.1 Arrival — Start Showing / Tenant Did Not Show Up

At the appointment the representative opens GezaLink and sees the booked showing.
Two buttons are available:

* **Start Showing**
* **Tenant Did Not Show Up**

### Start Showing

The application records:

* Start time (server timestamp — never the device clock)
* GPS location (device)
* Representative identity

**Location check (soft geofence).** The captured GPS is compared to the property:

```text
GPS within ~300m of the property  →  location verified ✓
GPS missing or far away            →  showing still starts,
                                       flagged as suspicious location
                                       for Finance / audit review
```

This deters "started from home" fraud without blocking a rep whose GPS is weak.

**Guards.**

* A showing already **Completed** or **Cancelled** cannot be started.
* Pressing Start again is **idempotent** — the recorded start time and GPS are
  never overwritten.
* Status becomes **In Progress**, and an immutable `showing_started` audit entry
  is written (rep, time, GPS, location flag).

---

## 7.2 Tenant Attendance — Showing Code

When the tenant arrives, the representative asks for the 6-digit **Showing Code**
the tenant received by SMS at scheduling.

```text
381947
```

The tenant reads the code aloud; the representative enters it.

```text
Showing Verified
```

**Rules.**

* The showing must already be **In Progress** — a code cannot be verified before
  the visit is started (enforces the real-world order).
* Re-entering a correct code is idempotent (stays Verified).
* A match stamps `code_verified_at` and marks the tenant confirmed.

The verified code is the **tamper-resistant proof** that a real tenant physically
attended — it anchors the platform's commission claim, so a representative can
never claim a showing happened when no one came.

---

## 7.3 No-Show — Tenant Did Not Attend

If the tenant never arrives, the representative presses **Tenant Did Not Show Up**.

* Allowed **only while the code is unverified** — once verified, attendance is
  proven and the showing can no longer be recorded as a no-show.
* A short **reason is required** (recorded on the showing).
* The showing closes with outcome **Tenant Did Not Attend**, a `showing_completed`
  audit entry is written, and the Call Center is notified to re-engage the lead.

---

## 7.4 Completion & Outcome

After a **verified** visit the representative presses **Completed** and selects one
outcome:

```text
Completed
   │
   ├─ Interested        →  Stage 8. Negotiation (lead → Negotiating)
   ├─ Not Interested    →  re-engagement loop (7.5)
   ├─ Needs Follow-up   →  re-engagement loop (7.5)
   └─ Owner Cancelled   →  showing cancelled, calendar slot freed,
                            listing flagged for an availability re-check
```

**Guards.**

* Completion requires the showing to be **In Progress**.
* Every outcome except *Tenant Did Not Attend* requires a **verified code**.
* An immutable `showing_completed` audit entry (rep, outcome, note, timestamp) is
  written.
* Non-closing outcomes notify the Call Center.

---

## 7.5 Call Center Adjustments — Reschedule & Property Swap

A tenant does not only speak to the field rep — they can call the Call Center
at any point after a showing exists (Stage 6) to ask for a different time, or
to say they don't want to see this property at all. Two independent,
**Call-Center-only** actions cover this:

```text
Showing exists (Stage 6)
        │
        ▼
Tenant calls the Call Center
        │
   ┌────┴────┐
   ▼         ▼
Reschedule   Swap Property
(same rep,   (different listing,
 new slot)    re-verify + re-schedule)
```

**The gate — "not yet verified."** Both actions treat a **live, verified**
showing as untouchable: once the Showing Code is verified the tenant is
confirmed physically at the property, so that specific visit is a fact in
progress, not a plan.

* **Reschedule** applies only to a live showing that has not started
  (`scheduled`). Once the rep starts it, or it finishes, it can no longer be
  rescheduled — the field flow (7.1–7.4) owns it from there.
* **Swap** stays available right up to that same gate, and — crucially —
  *also after a showing has finished with a non-closing outcome* (that is the
  re-engagement path, §7.5.2). It is blocked only while a live showing is
  mid-visit (verified) or the lead has moved into negotiation.

---

### 7.5.1 Reschedule Showing

The tenant wants the same property, just a different time.

```text
Operator opens the showing
        │
        ▼
Picks a new slot on the SAME assigned rep's calendar
        │
        ▼
Old slot freed  🔴 → 🟢
New slot booked 🟢 → 🔴
        │
        ▼
Rep notified (push · SMS · in-app)
Tenant notified (SMS, new appointment details)
```

* The assigned representative does **not** change — only the date/time.
* The new slot must be 🟢 Available on that same rep's calendar (Stage 6 rules
  apply unchanged: only `available` slots are schedulable).
* An immutable audit entry records the old slot, the new slot, the actor, and
  the timestamp.
* Refused once the showing is past the gate above (verified or terminal).

---

### 7.5.2 Swap Property

The tenant does not want to see this property — whether they say so on the
phone before ever visiting, or after a showing that didn't work out. Either
way, the **lead is never discarded**; it is re-pointed to a different listing.

```text
Tenant says "not interested" (by phone, any time before the gate) OR
Showing outcome is Not Interested / Needs Follow-up /
                   Tenant Did Not Attend / Owner Cancelled
        │
        ▼
Lead stays alive, (returns to) the Call Center queue
        │
        ▼
Operator opens the lead → "Swap Property"
        │
        ▼
Picks a similar listing  →  the SAME lead is re-pointed to it
        │                     (lead.listing_id = new property, status = Qualified)
        ▼
If a showing is still live on the old listing, it is cancelled and its
calendar slot freed automatically as part of the swap
        │
        ▼
Stage 5 — re-confirm the NEW property's availability
        │
        ▼
Stage 6 — schedule a fresh showing on the new property
```

The operator re-points the tenant's existing lead onto another property (chosen
from the similar-listing recommendations, §4.7) instead of re-qualifying from
scratch. Because it is a **different** property, availability is always
re-verified (Stage 5) before a new showing is scheduled — the system never
books a showing on a property nobody re-checked. The original showing history
is preserved; the lead simply carries forward to the new property.

**Guards.** Swapping is refused when:

* A **live** showing on the current listing has already been **verified** — the
  tenant is confirmed physically present at that property right now. That visit
  is a fact in progress, not a plan, so it can't be swapped out from under; the
  rep must finish it first. (A *finished* showing never blocks a swap — a
  completed visit with a non-closing outcome is exactly the re-engagement path,
  and its `code_verified` flag is irrelevant here.)
* The lead is already in **negotiation** or **closed** (`negotiating` /
  `offer_submitted` / `counter_offer` / `agreement_reached` / `converted`).
* The target must be an **active, managed (high-value)** listing, and different
  from the current one.

Any **live but not-yet-verified** showing on the old listing is cancelled and
its calendar slot freed as part of the swap (the assigned rep and tenant are
notified) — the lead is never left pointing at two properties at once.

---

## Security & integrity summary

* **Ownership** — only the assigned representative can start / verify / complete
  a showing; only the Call Center can reschedule or swap-property (§7.5).
* **Forward-only state machine** — Scheduled → In Progress → Verified → Completed;
  no step can be skipped (a code can't be verified before Start).
* **Idempotent** Start and Verify — repeat taps never rewrite recorded facts.
* **Immutable audit trail** — one entry per transition
  (`showing_started` / `showing_verified` / `showing_completed` /
  `showing_rescheduled` / `lead_property_swapped`).
* **Location evidence** — GPS captured on Start; out-of-range/missing is flagged,
  not silently trusted.
* **Attendance proof** — the verified Showing Code is the anti-fraud anchor; a
  no-show is only valid while that proof is absent, and it's the same anchor
  that locks a showing against reschedule/swap once crossed (§7.5).

---

# Stage 8. Negotiation

If interested,

the Lead enters negotiation.

```text
Lead status

Negotiating
```

Negotiation itself is **manual and off-platform** — the assigned representative
(Premium Broker or SubCity Admin) calls the tenant/buyer and the owner/seller
by phone and works out price and terms directly with them. The system does
**not** track individual offers, counter-offers, or an "agreement reached"
state; there is nothing to record here except that the lead is in this phase.

Once the two sides verbally agree on a price and terms, the representative
moves straight to **Stage 9 — Deal Closure** and records what was agreed.
Closing the deal is what concludes the negotiation.

---

# Stage 9. Deal Closure

Once the tenant/buyer and the owner/seller reach a final agreement by phone (Stage 8), the assigned SubCity Admin or Premium Broker clicks "Close Deal" — from the Lead, or directly from the Listing.

Instead of immediately generating an invoice, the system opens a Deal Closure Form.

The representative asks both parties directly and records the factual details of the transaction:

Closing Price (the negotiated amount) *

Required

Contract Type

• Rental
• Sale

Buyer/Tenant Name *

Required

Buyer/Tenant Phone *

Required

Seller/Owner Name *

Required

Seller/Owner Phone *

Required

Payment Method *

• Bank Transfer
• Telebirr
• Chapa
• Cash

(Their preferred method — asked manually, not selected by either party online.)

Bank / Payment Transaction Reference *

Required

Supporting Documents

• Signed Lease Agreement
• Sale Agreement
• Payment Receipt
(Optional / Required depending on transaction type)

Remarks

Optional

The representative cannot manually calculate or edit any financial values, including:

Total Commission
Company Share
City Share
SubCity Share
Broker Share

After submitting the Deal Closure Form, the system automatically:

Creates a Deal Record with a status of Pending Financial Verification.
Links the Deal to the originating Lead (if any) and marks that Lead Converted — this is the moment the negotiation concludes.
Calculates the Total Commission using the verified Closing Price and the platform's commission rules.
Calculates the commission distribution according to the configured Commission Settings.
Stores all calculated values as read-only financial records.
Generates a **Legal Agreement document** — a printable page stating the property, the agreed price and terms, and the buyer/tenant and seller/owner identities exactly as recorded above. It carries blank signature lines for the buyer/tenant, the seller/owner, and the GezaLink representative, meant to be printed and signed in person (wet ink) as the transaction's legal-compliance record — not an in-app e-signature.
Notifies the City Finance Team that a new transaction is awaiting verification.
Deal Status

Pending Financial Verification

The representative is taken straight to the Legal Agreement after submitting, and can return to print/download it — and later the Invoice once City Finance verifies the deal (Stage 10) — from the transaction's page at any time.

# Stage 10. Financial Verification

The City Finance Team reviews:

Closing Price
Payment Method
Payment Transaction Reference
Supporting Documents
Bank Transfer Confirmation

If the payment is successfully received and all information is valid, City Finance clicks "Verify Payment".

The system then:

Marks the Deal as Verified.
Generates the official Invoice.
Changes the Invoice Status to Active.
Creates commission payment records for all eligible parties.
Invoice Status

Active

Commission payment statuses are created independently:

Broker Commission

Unpaid
SubCity Commission

Unpaid
City Commission

Received
Company Commission

Received

The Broker and SubCity Admin can immediately view the transaction from their dashboards, including:

Property Information
Closing Price
Total Commission
Their Commission Amount
Invoice Number
Commission Payment Status (Unpaid / Paid)

Stage 11. Commission Settlement

Once the transaction has been successfully verified and the invoice becomes Active, the commission for each eligible party becomes payable.

Each commission is managed independently, allowing payments to be made at different times without affecting the overall transaction.

The City Finance Team initiates commission payments separately for:

Broker
SubCity Operations

For every commission payment, the City Finance Team must provide the following information before the payment can be submitted:

Payment Method *

• Bank Transfer
• Telebirr
• Chapa
• Cash

Payment Transaction Reference *

Mandatory

Payment Date *

Mandatory

Remarks

Optional

The system does not allow a commission to be marked as paid unless a valid Payment Transaction Reference has been recorded.

Each commission follows the following lifecycle:

Broker Commission
Unpaid

↓

Payment Submitted

↓

Paid
SubCity Commission
Unpaid

↓

Payment Submitted

↓

Paid

When a commission payment is completed, the system records a permanent audit trail containing:

Payment Method
Payment Transaction Reference
Payment Date
Amount Paid
Paid By (City Finance User)
Recipient
Timestamp
Optional Remarks

These records are immutable and cannot be edited after confirmation. Any correction must be performed through a separate adjustment or reversal transaction, preserving the complete financial audit history.

The Broker and SubCity Admin can view their commission history in real time from their dashboards, including:

Property Information
Invoice Number
Closing Price
Your Commission
Commission Status (Unpaid / Payment Submitted / Paid)
Payment Method
Payment Transaction Reference
Payment Date

# Complete High-Value Lifecycle

```text
Listing Published
        │
        ▼
Tenant Clicks "Call GezaLink"
        │
        ▼
ContactAttempt Created
        │
        ▼
Customer Calls Call Center
        │
        ▼
Call Center Converts ContactAttempt → Lead
        │
        ▼
Lead Qualification
        │
        ▼
Property Availability Verification
        │
        ├──────────────► Property Unavailable
        │                    │
        │                    ▼
        │            Recommend Similar Listings
        │
        ▼
Schedule Showing
        │
        ▼
ShowingRequest Created
        │
        ▼
Showing Verified
        │
        ▼
Negotiation (manual, by phone — off-platform)
        │
        ▼
Deal Closed (Stage 9 — price, buyer, seller, payment method recorded;
             Legal Agreement generated; Lead → Converted)
        │
        ▼
Invoice Created
        │
        ▼
Tenant Pays Commission
        │
        ▼
City Finance Verifies Payment
        │
        ▼
Invoice Approved
        │
        ▼
Broker Commission = Unpaid
SubCity Commission = Unpaid
        │
        ▼
City Finance Pays Broker
        │
        ▼
Broker Status = Paid
        │
        ▼
City Finance Pays SubCity
        │
        ▼
SubCity Status = Paid
        │
        ▼
Transaction Completed
```
