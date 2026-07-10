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
* WhatsApp confirmation
* Appointment details

---

# Stage 7. Showing

At the appointment,

the assigned representative arrives.

The representative opens GezaLink.

Presses

Start Showing

The application records

* Start time
* GPS
* Representative

When the tenant arrives,

the representative asks for the generated Showing Code.

Example

```text
381947
```

The tenant reads the code.

The representative enters it.

The system confirms

```text
Showing Verified
```

This prevents representatives from claiming a showing happened when no tenant attended.

After the visit,

the representative selects

```text
Completed

↓

Interested

or

Not Interested

or

Needs Follow-up

or

Owner Cancelled

or

Tenant Did Not Attend
```

---

# Stage 8. Negotiation

If interested,

the Lead enters negotiation.

Possible statuses

```text
Negotiating

↓

Offer Submitted

↓

Counter Offer

↓

Agreement Reached
```

---

# Stage 9. Deal Closure

Once the tenant and owner reach a final agreement, the assigned SubCity Admin or Premium Broker clicks "Close Deal".

Instead of immediately generating an invoice, the system opens a Deal Closure Form.

The representative records only the factual details of the transaction:

Closing Price *

Required

Contract Type

• Rental
• Sale

Buyer/Tenant Name *

Required

Buyer/Tenant Phone *

Required

Payment Method *

• Bank Transfer
• Telebirr
• Chapa
• Cash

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
Calculates the Total Commission using the verified Closing Price and the platform's commission rules.
Calculates the commission distribution according to the configured Commission Settings.
Stores all calculated values as read-only financial records.
Notifies the City Finance Team that a new transaction is awaiting verification.
Deal Status

Pending Financial Verification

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
Negotiation
        │
        ▼
Agreement Reached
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
