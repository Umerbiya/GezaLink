
# GezaLink Partner — Broker Mobile App
## Complete Specification (Standalone App)

for GezaLink Partner use light red primary color

This is a **dedicated, separate mobile application** for brokers only.
It is entirely distinct from the GezaLink public consumer app.
Members of the public download the GezaLink consumer app to browse and contact listings.
Brokers download **GezaLink Partner** to manage listings, deals, showings, and commissions.

---

# Architecture Principle

```
GezaLink (Public App)          GezaLink Partner (Broker App)
──────────────────────          ──────────────────────────────
Tenants / Buyers                Brokers only
Browse listings                 Manage listings
Contact via platform            Manage deals and commissions
Save favourites                 Execute showings
                                Manage schedule (Premium)

Shared backend / API — separate mobile codebases
```

The Broker App has **no self-registration flow**. A broker cannot create their own account inside this app. Credentials are issued only after a broker application is approved by a SubCity Admin through the web dashboard. This keeps the broker pool clean and verified from day one.

---

# Part 1 — Pre-Login: Onboarding Screens

When a user opens GezaLink Partner for the first time (fresh install, or after clearing app data), they are shown **3 onboarding introduction screens** before reaching the login screen. These screens are skipped on subsequent opens once the user has logged in before.

---

## Screen O-1: Welcome

```
[App Logo]
GezaLink Partner

[Illustration: broker shaking hands with client]

Your Professional Property Partner

Manage listings, close deals, and grow your
real estate business — all in one place.

● ○ ○      [Next →]
```

---

## Screen O-2: How It Works

```
[Illustration: listings, calendar, commission icons]

From Listing to Commission — Streamlined

✦ Publish and manage your property listings

✦ Schedule and conduct property showings

✦ Track deals and watch your commissions in real time

○ ● ○      [← Back]   [Next →]
```

---

## Screen O-3: Get Started

```
[Illustration: verified badge, professional ID]

For Verified GezaLink Brokers

This app is for approved GezaLink broker partners.
You need a broker account to log in.

Already a broker? Log in below.
Not a broker yet? Apply and get verified to join the network.

○ ○ ●      [Get Started]
```

Tapping **Get Started** takes the user to the Login screen.

---

# Part 2 — Login Screen

The Login screen is the only entry point into the app. There is no Sign Up button anywhere in the broker app.

```
[App Logo]
GezaLink Partner

[ Phone Number                ]

[ Password                    ]

         [Log In]

      Forgot Password?

─────────────────────────────

Want to join as a broker?
→ Apply to Become a Broker      ← tappable link
```

## Login States

```
Correct credentials + Approved Broker
  → Enter app (Dashboard tab)

Correct credentials + Application Pending
  → Blocked at login, show Application Status screen

Correct credentials + Application Rejected
  → Blocked at login, show rejection reason + re-apply option

Correct credentials + No broker account found
  → "No broker account found. Apply to become a broker."
     with link to application form

Wrong credentials
  → "Incorrect phone or password" error

Forgot Password
  → Phone OTP reset flow
```

---

# Part 3 — Apply to Become a Broker Flow

Triggered by tapping the link on the Login screen. The application is reviewed on the **SubCity Admin web dashboard** — not inside this app.

## Step 1: Personal Information

```
← Back
Apply to Become a Broker
Step 1 of 3 — Personal Info

Full Name *
[ ________________________________ ]

Phone Number *
[ ________________________________ ]
(OTP verified)

Email Address
[ ________________________________ ]

SubCity of Operation *
[ Select SubCity              ▾ ]

                         [Next →]
```

## Step 2: Professional Information

```
← Back
Apply to Become a Broker
Step 2 of 3 — Professional

Company / Agency Name
[ ________________________________ ]
(leave blank if independent)

Years of Experience *
[ Select                      ▾ ]

National ID Number *
[ ________________________________ ]

Business License No.
[ ________________________________ ]
(if applicable)

                         [Next →]
```

## Step 3: Documents Upload

```
← Back
Apply to Become a Broker
Step 3 of 3 — Documents

National ID Photo *
[ Upload / Camera ]

Profile Photo *
[ Upload / Camera ]

Business License
[ Upload ]
(optional)

Additional Documents
[ Upload ]

              [Submit Application]
```

## Post-Submission Screen

```
         ✅

  Application Submitted!

  Your application has been sent to the
  GezaLink team in your SubCity.

  You will receive an SMS notification
  once your application is reviewed.

  Reference: KL-2026-04821

        [Back to Login]
```

## Application Review — SubCity Admin Web Dashboard

```
SubCity Admin opens Broker Applications list on web dashboard

↓

Reviews submitted documents and information

├── Approves
│     ├── Assigns tier = Standard Broker
│     ├── Creates broker account (phone + temp password)
│     └── Sends SMS:
│           "Your GezaLink broker application is approved.
│            Download GezaLink Partner and log in with
│            your registered phone number.
│            Temporary password: XXXXXX"
│
└── Rejects
      ├── Enters rejection reason
      └── Sends SMS:
            "Your GezaLink broker application was not approved.
             Reason: [reason]. You may reapply."
```

- Every broker starts as **Standard Broker** on approval.
- Promotion to Verified or Premium is done by City Admin — never self-selected.
- The broker then opens GezaLink Partner, logs in, and is prompted to change their temporary password immediately.

---

# Part 4 — Application Status Screen (Pending / Rejected Login Block)

If a user logs in but their application is still under review or was rejected, they land here instead of the Dashboard.

## Pending State

```
         🕐

  Application Under Review

  Reference: KL-2026-04821
  Submitted: July 5, 2026

  Your application is being reviewed by the
  GezaLink team in your SubCity. You will
  be notified by SMS once a decision is made.

        [Log Out]
```

## Rejected State

```
         ❌

  Application Not Approved

  Reason:
  "Documents provided were not clearly legible.
   Please resubmit with clearer copies."

  You may revise and resubmit your application.

  [Reapply]          [Log Out]
```

Tapping Reapply re-opens the 3-step application form with previously entered data pre-filled.

---

# Part 5 — Inside the App (Approved Brokers)

## First Login — Forced Password Change

```
Broker logs in with temporary password

↓

[ New Password         ]
[ Confirm New Password ]
[Set Password]

↓

Proceeds to Dashboard
```

## Bottom Navigation

```
Standard / Verified Broker — 4 tabs:
  🏠 Dashboard  |  🏢 Listings  |  🤝 Deals  |  👤 Profile

Premium Broker — 5 tabs:
  🏠 Dashboard  |  🏢 Listings  |  🤝 Deals  |  📅 Schedule  |  👤 Profile
```

The Schedule tab is **completely absent** from Standard and Verified broker navigation — not shown as disabled or locked, simply not present.

---

# Part 6 — Dashboard Tab

```
Good morning, Dawit 👋
Standard Broker · Bole SubCity

COMMISSION SUMMARY
┌─────────────────┐  ┌──────────────────────┐
│  Total Deals    │  │  Total Received      │
│      24         │  │  ETB 182,500         │
└─────────────────┘  └──────────────────────┘
┌────────────────────────────────────────────┐
│  Pending Payment                ETB 45,000 │
└────────────────────────────────────────────┘

DEALS BY STATUS
┌───────────┬───────────┬───────────┐
│  Pending  │  Active   │   Paid    │
│     3     │     5     │    16     │
└───────────┴───────────┴───────────┘
(tap any card to open filtered Deals list)

LISTINGS SUMMARY
┌──────────┬──────────┬────────────┐
│  Active  │ Pending  │  Rejected  │
│    12    │    2     │     1      │
└──────────┴──────────┴────────────┘

RECENT ACTIVITY
· Commission paid — Bole 3BR          Jul 8
· New showing assigned                Jul 7
· Listing approved                    Jul 6
```

Definitions:
- **Total Deals Closed** — all-time count of deals the broker has been party to.
- **Total Received** — sum of commissions where status = Paid.
- **Pending Payment** — sum of commissions on Active deals (Unpaid + Payment Submitted) not yet paid out.
- Recent Activity is a reverse-chronological notification feed.

---

# Part 7 — Listings Tab

## 7.1 Listings List Screen

```
My Listings                           [+ New]

[All] [Active] [Pending] [Rejected] [Rented] [Sold] [Temp Closed]

┌──────────────────────────────────────────────────┐
│ [Photo]  3BR Apartment, Bole                     │
│          ETB 25,000 / month  ● Active            │
│          2 active leads                          │
└──────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────┐
│ [Photo]  2BR Villa, Kirkos                       │
│          ETB 4,200,000  🕐 Pending Approval      │
│          Awaiting SubCity Admin review           │
└──────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────┐
│ [Photo]  Studio, Yeka                            │
│          ETB 8,000 / month  ✕ Rejected           │
│          Tap to see reason                       │
└──────────────────────────────────────────────────┘
```

## 7.2 Create / Edit Listing Form

```
Photos *               (upload up to 10, reorderable)
Title *
Property Type *        (Apartment / Villa / Office / Land / Commercial / Other)
Listing Type *         (For Rent / For Sale)
Price *                (ETB)
SubCity *
Woreda
Specific Address / Description *
Bedrooms               (residential)
Bathrooms              (residential)
Size (sqm)
Floor
Amenities              (multi-select: parking, generator, water tank, etc.)
Description
```

On Save:

```
Standard Broker
  → Status = Pending Approval
  → Toast: "Listing submitted for review. You'll be notified when approved."

Verified / Premium Broker
  → Status = Active
  → Toast: "Listing published successfully."
```

## 7.3 Listing Status Flow — Standard Broker

```
Create or Edit Listing
        │
        ▼
Status = Pending Approval
        │
        ├── SubCity Admin Approves ──► Active (visible on marketplace)
        │
        └── SubCity Admin Rejects
              ├── Rejection reason stored
              ├── Broker notified (push + SMS)
              └── Status = Rejected
                    │
                    ▼
              Broker edits and resubmits
                    │
                    ▼
              Status = Pending Approval (cycle repeats)
```

Every edit to an already-Active listing by a Standard Broker re-triggers Pending Approval. The listing is paused (not visible on marketplace) while under review.

## 7.4 Listing Status Flow — Verified / Premium Broker

```
Create or Edit Listing → Status = Active immediately
```

City Admin retains the right to flag or suspend any listing at any time regardless of tier. A broker whose listing is suspended by City Admin sees a "Suspended by Admin" badge and cannot re-activate it themselves — they must contact their SubCity Admin.

## 7.5 Manual Status Change (Broker-Initiated)

Available on any Active listing the broker owns via [Change Status]:

```
├── Rented Outside Platform
│     → Listing removed from marketplace
│     → No commission tracked (happened outside platform)
│
├── Sold Outside Platform
│     → Same as above
│
└── Temporarily Closed
      → Listing hidden from marketplace
      → Broker can reactivate later
        (Standard → Pending Approval, Verified/Premium → Active)
```

## 7.6 System-Driven Statuses (Read-Only in Broker App)

Set by Call Center / operations, displayed but not editable by broker:

```
Unavailable        — call center confirmed during lead qualification
Under Negotiation  — a lead has reached Stage 8 (Agreement Reached)
```

---

# Part 8 — Deals Tab

## 8.1 Deals List Screen

```
My Deals

[Pending]  [Active]  [Paid]

── PENDING (3) ──────────────────────────────────

┌──────────────────────────────────────────────┐
│ Bole 3BR Apartment                           │
│ Closing Price: ETB 420,000                   │
│ Your Commission: ETB 12,600                  │
│ Invoice: INV-2026-00412                      │
│ 🕐 Pending Financial Verification            │
└──────────────────────────────────────────────┘

── ACTIVE (5) ───────────────────────────────────

┌──────────────────────────────────────────────┐
│ Kirkos Villa                                 │
│ Closing Price: ETB 4,200,000                 │
│ Your Commission: ETB 126,000                 │
│ Invoice: INV-2026-00389                      │
│ 💛 Commission Unpaid                         │
└──────────────────────────────────────────────┘

── PAID (16) ────────────────────────────────────

┌──────────────────────────────────────────────┐
│ Yeka Studio                                  │
│ Closing Price: ETB 95,000                    │
│ Your Commission: ETB 2,850                   │
│ Invoice: INV-2026-00301                      │
│ ✅ Paid — July 3, 2026                       │
└──────────────────────────────────────────────┘
```

## 8.2 Deal Detail Screen

```
← Back      Deal Detail

PROPERTY
3BR Apartment, Bole
[View Listing]

TRANSACTION
Contract Type:    Rental
Closing Price:    ETB 420,000
Payment Method:   Bank Transfer
Invoice No.:      INV-2026-00412
Invoice Status:   Active

TENANT
Name:   Almaz Kebede
Phone:  +251 91X XXX XXXX

YOUR COMMISSION
Amount:   ETB 12,600
Status:   💛 Unpaid

─────────────────────────────────────────────
(shown once paid:)

COMMISSION PAYMENT
Method:     Telebirr
Reference:  TLB-20260703-8821
Date:       July 3, 2026
Paid By:    Finance Team
```

Commission amounts are always **read-only**. The broker sees the calculated value but can never set or edit it.

## 8.3 Deal Closure Form (Premium Broker Only)

When a showing results in Interested and negotiations conclude, the assigned Premium Broker closes the deal:

```
Negotiation → Agreement Reached

↓

[Close Deal]  (only visible to Premium Broker and SubCity Admin)

↓

Deal Closure Form

Closing Price *             (ETB — number input)
Contract Type *             (Rental / Sale)
Buyer/Tenant Name *
Buyer/Tenant Phone *
Payment Method *            (Bank Transfer / Telebirr / Chapa / Cash)
Payment Transaction Reference *
Supporting Documents
  · Signed Lease Agreement  (upload)
  · Sale Agreement          (upload)
  · Payment Receipt         (upload)
Remarks                     (optional)

[Submit Deal]

↓

Deal Status = Pending Financial Verification
Toast: "Deal submitted. City Finance will verify and activate your commission."
```

Fields NOT on the form (system-calculated, never entered by broker):
Total Commission, Company Share, City Share, SubCity Share, Broker Share.

Standard and Verified brokers see no [Close Deal] button.

---

# Part 9 — Schedule Tab (Premium Broker Only)

This tab is entirely absent from Standard and Verified broker navigation.

## 9.1 Time Slot Structure

Each day is divided into four fixed slots:

```
Slot 1 — 06:00 to 09:00
Slot 2 — 09:00 to 12:00
Slot 3 — 14:00 to 17:00
Slot 4 — 17:00 to 20:00
```

## 9.2 Color Code System

```
🟢 Green  — Available          Free slot, ready for Call Center showing assignment
🔴 Red    — Showing Scheduled  A property viewing is assigned in this slot
🟡 Yellow — Personal Time      Broker blocked this for personal reasons
🔵 Blue   — Company Activity   Meeting, training, weekly learning, company event
⬜ Grey   — Completed          Past showing already conducted (archived red slot)
```

## 9.3 Month Calendar View (Default)

```
← June               July 2026              August →

Mon   Tue   Wed   Thu   Fri   Sat   Sun

 —     1     2     3     4     5     6
      🟢🔴  🟢🟢  🔴🔴  🟢🔴  🟢🟢  🟢🟢
      🟢🟡  🟢🟢  🔴🔴  🟢🔵  🟢🟢  🟡🟢

 7     8     9    10    11    12    13
🟢🟢  🔴🔴  🟢🔴  🟢🟢  🔴🔴  🟢🟢  🟢🟢
🟢🟢  🔴🔴  🟡🟢  🟢🟡  🔴🔴  🟢🟢  🟢🟢
```

Each date cell shows four colored dots for the four time slots. The broker gets a visual overview of the entire month at a glance. Tapping a date opens the Daily Detail View.

## 9.4 Daily Detail View

```
← Back        Thursday, July 10

06:00 – 09:00
🟢 Available
[Block as Personal]   [Block as Company]

─────────────────────────────────────────────

09:00 – 12:00
🔴 Showing Scheduled
┌────────────────────────────────────────┐
│ Property:  3BR Apartment, Bole         │
│ Lead Ref:  LD-2026-00831              │
│                                        │
│ Tenant:    Selam Tesfaye              │
│ Phone:     +251 91X XXX XXXX          │
│ [📞 Call]          [💬 WhatsApp]      │
│                                        │
│ [Start Showing]        [Reschedule]   │
└────────────────────────────────────────┘

─────────────────────────────────────────────

14:00 – 17:00
🟢 Available
[Block as Personal]   [Block as Company]

─────────────────────────────────────────────

17:00 – 20:00
🟡 Personal Time
[Remove Block]
```

For any Showing Scheduled slot: property name, lead reference, tenant full name, and tappable phone (call or WhatsApp) so the broker can coordinate directly with the tenant.

## 9.5 Blocking / Availability Control

```
Broker taps [Block as Personal] on an Available 🟢 slot
  → Slot becomes 🟡 Personal Time
  → Removed from Call Center assignable pool immediately

Broker taps [Block as Company] on an Available 🟢 slot
  → Slot becomes 🔵 Company Activity
  → Removed from Call Center assignable pool immediately

Broker taps [Remove Block] on a 🟡 or 🔵 slot
  → Slot returns to 🟢 Available
  → Re-enters Call Center assignable pool
```

The broker cannot manually create a Showing on their own calendar. Showings are created only by the Call Center (Stage 6 of the platform workflow) or via the reschedule flow.

## 9.6 Rescheduling a Showing

After the Call Center assigns a showing, the tenant may contact the broker to request a different time. The broker handles this inside the app:

```
Broker opens the 🔴 Showing Scheduled slot → taps [Reschedule]

↓

Full calendar shown with 🟢 Available slots highlighted
(across current and future days)

↓

Broker selects a new 🟢 slot

↓

System:
  ├── Old slot → returns to 🟢 Available
  ├── New slot → becomes 🔴 Showing Scheduled
  │              (same lead, tenant, property carried over)
  ├── Tenant notified via SMS + WhatsApp:
  │     "Your showing for [Property] has been rescheduled
  │      to [Date] at [Time]."
  ├── Call Center receives notification of the change
  └── ShowingRequest record updated: new date/time +
        audit note "Rescheduled by Broker [name] [timestamp]"
```

If no 🟢 slots are available within a reasonable window:

```
"No available slots found.
 Contact your SubCity Admin or the Call Center
 to reassign this showing."

[Contact Call Center]
```

Rescheduling moves only the time — not the assigned representative. Reassignment is handled by SubCity Admin on the web dashboard.

## 9.7 Blocked by City Admin

If City Admin blocks the broker from receiving new showings:

```
Schedule tab shows persistent banner:

⚠️ "You are currently restricted from new showing
    assignments by City Admin. Existing showings
    are unaffected. Contact your SubCity Admin
    for details."
```

- Existing 🔴 slots remain and must still be fulfilled.
- No new 🔴 slots can be created on this calendar.
- The Call Center's assignment screen will not show this broker as available.
- Banner disappears automatically once the block is lifted.

---

# Part 10 — Showing Execution Flow

Applies to Premium Brokers for any showing assigned to them.

## 10.1 Start Showing

```
Broker arrives at property

↓

Opens the 🔴 Showing Scheduled slot → Daily Detail View

↓

Taps [Start Showing]

↓

App records:
  ├── Start Time (server timestamp)
  ├── GPS coordinates at moment of tap
  └── Representative ID (logged-in broker)

ShowingRequest status → In Progress

↓

Screen: Showing Active Mode

🔴 SHOWING IN PROGRESS

Property:  3BR Apartment, Bole
Started:   09:14 AM
Location:  Confirmed ✅

Waiting for tenant...

┌──────────────────────────────────────────┐
│  Enter Showing Code                      │
│  [ _ _ _ _ _ _ ]                        │
│             [Verify Code]                │
└──────────────────────────────────────────┘
```

## 10.2 Showing Code Verification

The tenant receives a 6-digit Showing Code via SMS and WhatsApp at scheduling time. The code is unique per ShowingRequest.

```
Tenant arrives at property

↓

Broker asks: "What is your showing code?"

↓

Tenant reads code aloud (e.g., 381947)

↓

Broker enters code and taps [Verify Code]

↓

System validates code against ShowingRequest

├── Code matches
│     ↓
│   "Showing Verified ✅"
│   Tenant attendance recorded
│   Proceed with the showing
│
└── Code does not match
      ↓
    "Incorrect code. Ask the tenant to check
     their SMS or notification confirmation."
    Retry allowed (each mis-entry is logged)
```

This mechanism prevents a broker from marking a showing complete when the tenant never actually attended.

## 10.3 Post-Showing Outcome

```
Broker taps [Complete Showing]

↓

Select Outcome:

  ✅  Interested
      Tenant wants to proceed

  ❌  Not Interested
      Tenant does not want the unit

  🔄  Needs Follow-up
      Tenant is undecided

  🚫  Owner Cancelled
      Owner was unavailable or withdrew the property

  👻  Tenant Did Not Attend
      No-show (showing code was never verified)
```

### Interested

```
Lead → Negotiation (Stage 8)
Slot → ⬜ Completed (greyed with checkmark)
[Close Deal] button becomes available on the lead
```

### Not Interested

```
Lead closed
Call Center notified to suggest similar listings to tenant
Slot → ⬜ Completed
```

### Needs Follow-up

```
Lead stays open
Broker can add a follow-up note
Call Center notified to re-engage tenant
Slot → ⬜ Completed
```

### Owner Cancelled

```
Showing marked cancelled by owner
Listing flagged for availability re-check
Call Center notified
Slot → ⬜ Completed (labelled "Owner Cancelled")
```

### Tenant Did Not Attend

```
No-show recorded (note: code was never verified — system enforces this)
Call Center notified to re-engage tenant
Slot → ⬜ Completed (labelled "No Show")
```

---

# Part 11 — Profile Tab

```
[Profile Photo]
Dawit Bekele
Standard Broker  ·  Bole SubCity

Phone:         +251 91X XXX XXXX
Email:         dawit@email.com
Member Since:  March 2025

─────────────────────────────────────────────

Documents
· National ID          ✅ Verified
· Business License     ⏳ Under Review

─────────────────────────────────────────────

Broker Status
✅ Active

(if blocked by City Admin:)
⚠️ Restricted by City Admin

─────────────────────────────────────────────

Account
Change Password
Notification Preferences
Language  (Amharic / English)

[Log Out]
```

The tier badge (Standard / Verified / Premium) is always visible. The broker cannot change their tier — promotion is applied by City Admin externally and the badge updates automatically.

---

# Part 12 — Notifications

```
Application Events
  · Application submitted — reference number (in-app)
  · Application approved — login credentials (SMS)
  · Application rejected — with reason (SMS + in-app)

Listing Events
  · Listing approved — Standard Broker (push + in-app)
  · Listing rejected — with reason (push + in-app + SMS)
  · Listing suspended by City Admin (push + in-app)

Showing Events (Premium Broker)
  · New showing assigned to your calendar (push + SMS)
  · Showing rescheduled (push + SMS)
  · Showing reminder — 1 hour before slot (push)

Deal Events
  · Deal submitted successfully (in-app)
  · Deal verified by Finance — commission now Unpaid (push + in-app)
  · Commission payment submitted (push + in-app)
  · Commission paid — with payout details (push + SMS + in-app)

Account Events
  · Tier upgraded (push + SMS)
  · Blocked by City Admin (push + SMS)
  · Block lifted — showing assignments resumed (push + SMS)
```

---

# Part 13 — Permission Matrix

| Capability | Standard | Verified | Premium |
|---|---|---|---|
| Login to Broker App | Yes | Yes | Yes |
| Create / Edit listing | Yes → Pending | Yes → Active | Yes → Active |
| Delete / Archive listing | Yes | Yes | Yes |
| Manual listing status change | Yes | Yes | Yes |
| View own deals and commissions | Yes | Yes | Yes |
| Close a deal (Deal Closure Form) | No | No | Yes |
| Schedule tab visible | No | No | Yes |
| Block own calendar slots | — | — | Yes |
| Reschedule an assigned showing | — | — | Yes |
| Start Showing / verify showing code | — | — | Yes |
| Record post-showing outcome | — | — | Yes |

---

# Part 14 — App Entry Flow Summary

```
First Install
     │
     ▼
Onboarding Screen 1 — Welcome
     │
     ▼
Onboarding Screen 2 — How It Works
     │
     ▼
Onboarding Screen 3 — For Verified Brokers
     │
     ▼
Login Screen
     │
     ├── [Log In] ─────────────────────────────────────────┐
     │                                                      │
     └── [Apply to Become a Broker]                        │
               │                                           │
               ▼                                           │
         3-Step Application Form                           │
               │                                           │
            Submit                                         │
               │                                           │
         SubCity Admin reviews on web dashboard            │
               │                                           │
         Approved → broker account created                 │
               │                                           │
         SMS sent with temporary credentials               │
               │                                           │
         Broker opens app and logs in ─────────────────────┘
                    │
                    ▼
           Force Password Change
                    │
                    ▼
              Dashboard
                    │
          ┌─────────┴───────────────────┐
          │                             │
   Standard / Verified            Premium Broker
   4-tab navigation               5-tab navigation
                                  (includes Schedule)
```

---

This specification is the authoritative reference for **GezaLink Partner**, the standalone broker mobile app. It is designed to be handed directly to a coding agent (Claude Code / Cursor) for implementation against the existing `property-marketplace-reference.md` Prisma schema and backend API.