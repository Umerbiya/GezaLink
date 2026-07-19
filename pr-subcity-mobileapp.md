# Claude Code Prompt — GezaLink Partner Portal: SubCity Admin Field Operations

## Context

You are working on the **GezaLink Partner Portal**, a Next.js 15 App Router web application. The portal already has role-based access and is mobile-responsive. It currently serves:

- **City Admin** — platform-wide management
- **SubCity Admin** — subcity-level operations (currently web/office focused)
- **Brokers** — listing and deal management (Standard, Verified, Premium tiers)

The goal of this task is to **extend the Partner Portal with a full SubCity Admin field operations layer** so that SubCity Admins can perform all their critical tasks from a mobile browser while in the field — not just from a desktop in the office. This must be production-grade, role-gated, and built for long-term scaling.

---

## Role Clarification

SubCity Admin has two operating contexts:

1. **Office context** — approving broker applications, reviewing listings, managing commission settlements, viewing reports. Already handled by the existing web portal.

2. **Field context** — physically present at properties conducting showings, closing deals, managing showing calendars in real time. This is what you are building now.

The SubCity Admin's field capabilities must be **identical to Premium Broker field capabilities** (since both are assigned as showing representatives) plus **elevated administrative capabilities** (approving applications, approving listings, blocking broker schedules).

---

## What to Build

### 1. Broker Application Review (Field-Friendly)

SubCity Admin receives a push notification when a new broker application is submitted. From mobile:

**Applications List screen** (`/dashboard/subcity/applications`)
- Card-based list, mobile-first layout
- Filter tabs: Pending / Approved / Rejected
- Each card: applicant name, phone, subcity, submission date, document count
- Tap to open Application Detail

**Application Detail screen** (`/dashboard/subcity/applications/[id]`)
- Full applicant info: name, phone, email, subcity, experience, company/agency
- Uploaded documents viewable inline (ID photo, profile photo, license) — must open in a lightbox or full-screen viewer on mobile, not a new tab
- Two primary actions:
  - **Approve** → opens a small modal: confirm tier assignment (default Standard), confirm button
  - **Reject** → opens a modal with a required text field for rejection reason, confirm button
- On approval: system creates broker credentials, triggers SMS to applicant with temp password
- On rejection: system stores reason, triggers SMS to applicant
- Audit trail: every approval/rejection recorded with SubCity Admin ID and timestamp

---

### 2. Broker Listing Approval (Field-Friendly)

**Listings Review screen** (`/dashboard/subcity/listings/review`)
- Card list of Standard Broker listings awaiting approval
- Filter: Pending / Approved / Rejected / All
- Each card: property photo (thumbnail), title, price, broker name, submission date, listing type
- Tap to open Listing Detail

**Listing Detail Review screen** (`/dashboard/subcity/listings/review/[id]`)
- Full listing display: all photos (carousel), all fields (title, type, price, subcity, address, bedrooms, bathrooms, size, description, amenities)
- Broker information shown
- Two actions:
  - **Approve** → listing status becomes Active, broker notified (push + in-app)
  - **Reject** → modal requires rejection reason text, listing status becomes Rejected, broker notified with reason
- If a broker resubmits after rejection, the listing appears again in Pending with a "Resubmission" badge and shows the previous rejection reason for context
- City Admin can also see and action all listings across all subcities

---

### 3. Showing Schedule Management (Calendar — Field Use)

This is the most critical field feature. SubCity Admin manages their own showing calendar identically to a Premium Broker.

**Route:** `/dashboard/subcity/schedule`

**Time slot structure** — every day has exactly four slots:
- 06:00 – 09:00
- 09:00 – 12:00
- 14:00 – 17:00
- 17:00 – 20:00

**Color coding (must be consistent with broker mobile app):**
- 🟢 Green — Available (free for Call Center to assign)
- 🔴 Red — Showing Scheduled (assigned showing)
- 🟡 Yellow — Personal Time (self-blocked)
- 🔵 Blue — Company Activity (meeting, training, event)
- ⬜ Grey — Completed (past showing, archived)

**Month Calendar View:**
- Grid showing all days of the month
- Each date cell shows four colored dots (one per slot) so the SubCity Admin sees the full month at a glance
- Tap a date → Daily Detail View

**Daily Detail View:**
- Shows all four slots for the selected day
- Each slot card displays its color/status
- For 🟢 Available slots: show [Block as Personal] and [Block as Company] action buttons
- For 🟡 / 🔵 slots: show [Remove Block] button
- For 🔴 Showing Scheduled slots: show full tenant detail (name, phone as tappable call/WhatsApp link), property info, lead reference, [Start Showing] button, [Reschedule] button
- For ⬜ Completed slots: show outcome label (Interested / Not Interested / Needs Follow-up / Owner Cancelled / No Show), read-only

**Blocking logic:**
- Tapping [Block as Personal] on an Available slot → slot becomes Yellow, immediately removed from Call Center's assignable pool
- Tapping [Block as Company] → slot becomes Blue, same removal
- Tapping [Remove Block] → slot returns to Green, re-enters assignable pool
- SubCity Admin cannot manually create a Showing Scheduled slot — only the Call Center or reschedule flow creates Red slots

**Reschedule logic:**
- [Reschedule] on a Red slot → calendar opens with only Green slots highlighted
- SubCity Admin selects a new Green slot
- Old slot → returns to Green
- New slot → becomes Red (same lead/tenant/property carried over)
- Tenant notified via SMS + WhatsApp with new appointment details
- ShowingRequest record updated with new date/time + audit note "Rescheduled by SubCity Admin [name] [timestamp]"
- If no Green slots available: show message "No available slots. Escalate to Call Center." with a [Contact Call Center] button

**Blocked by City Admin state:**
- If City Admin has blocked this SubCity Admin from receiving new showings, show a persistent banner at the top of the Schedule screen: "You are currently restricted from new showing assignments by City Admin. Existing showings are unaffected."
- Existing Red slots remain actionable
- No new Red slots can be created via Call Center assignment

---

### 4. Showing Execution (Start → Verify → Outcome)

When a SubCity Admin is physically at a property for a scheduled showing, they execute the full showing flow from the portal on their mobile browser.

**Trigger:** [Start Showing] button on a Red slot in the Daily Detail View

**Step 1 — Start Showing:**
- POST to API: record start timestamp, GPS coordinates (request browser geolocation permission), SubCity Admin ID
- ShowingRequest status → In Progress
- UI transitions to "Showing Active" screen showing: property name, start time, GPS confirmed status

**Step 2 — Showing Code Verification:**
- The tenant received a 6-digit Showing Code via SMS/Notification when the showing was originally scheduled
- SubCity Admin enters the code into a 6-digit input field on the Showing Active screen
- [Verify Code] button → POST to API to validate code against ShowingRequest
- On match: display "Showing Verified ✅" confirmation, tenant attendance recorded
- On mismatch: display error "Incorrect code. Ask the tenant to check their SMS or Notification." Retry allowed, each mis-entry logged
- This step is mandatory — the SubCity Admin cannot proceed to Complete without the code being verified (or explicitly selecting "Tenant Did Not Attend" as the outcome)

**Step 3 — Post-Showing Outcome:**
- [Complete Showing] button → opens outcome selection screen
- Outcome options (must be a clear, large-tap-target mobile UI, not a dropdown):
  - ✅ Interested — tenant wants to proceed
  - ❌ Not Interested — tenant does not want the unit
  - 🔄 Needs Follow-up — tenant is undecided
  - 🚫 Owner Cancelled — owner unavailable or withdrew
  - 👻 Tenant Did Not Attend — no-show (only available if code was never verified; system should enforce this)
- Each outcome selection requires confirmation before submitting
- On submit: ShowingRequest updated with outcome + timestamp
- Outcome consequences (handled by API):
  - Interested → Lead status moves to Negotiation
  - Not Interested → Lead closed
  - Needs Follow-up → Lead remains open, Call Center notified
  - Owner Cancelled → Listing flagged for availability re-check, Call Center notified
  - Tenant Did Not Attend → Call Center notified to re-engage tenant
- After outcome submitted: slot on calendar → Grey (Completed) with outcome label

---

### 5. Deal Closure Form

SubCity Admin can close a deal when they have confirmed an agreement has been reached between tenant/buyer and owner.

**Route:** `/dashboard/subcity/deals/close` or accessible from within a Lead detail

**Deal Closure Form fields:**
- Closing Price * (ETB, number input)
- Contract Type * (Rental / Sale — radio or segmented control)
- Buyer/Tenant Name *
- Buyer/Tenant Phone *
- Payment Method * (Bank Transfer / Telebirr / Chapa / Cash — radio or segmented control)
- Payment Transaction Reference *
- Supporting Documents (file upload, multiple):
  - Signed Lease Agreement
  - Sale Agreement
  - Payment Receipt
- Remarks (optional textarea)

**Fields explicitly NOT on the form** (system-calculated, never input by user):
- Total Commission
- Company Share
- City Share
- SubCity Share
- Broker Share

**On submit:**
- Create Deal record with status = Pending Financial Verification
- System calculates all commission values automatically from Closing Price + commission rules
- City Finance Team notified
- Confirmation screen shown: "Deal submitted successfully. Reference: [Deal ID]. City Finance will verify and activate commissions."

---

## Technical Requirements

### Role Gating

Use the existing role-based middleware pattern in the app. All routes under `/dashboard/subcity/*` must:
- Require authenticated session
- Require role = `SUBCITY_ADMIN` or `CITY_ADMIN` (City Admin can access all SubCity Admin views across all subcities)
- Return 403 or redirect to `/unauthorized` for any other role

Do not create new auth infrastructure — extend what already exists.

### API Routes

Create the following API routes under `app/api/` following the existing pattern in the codebase:

```
POST   /api/applications/[id]/approve
POST   /api/applications/[id]/reject

POST   /api/listings/[id]/approve
POST   /api/listings/[id]/reject

GET    /api/schedule/[userId]
POST   /api/schedule/slots/block
DELETE /api/schedule/slots/[slotId]/unblock
POST   /api/schedule/showings/[showingId]/reschedule

POST   /api/showings/[id]/start
POST   /api/showings/[id]/verify-code
POST   /api/showings/[id]/complete

POST   /api/deals/close
```

All routes must validate the request body with Zod, return typed responses, and handle errors with consistent HTTP status codes.

### Database

Use Prisma (the existing client). Do not alter the schema unless a new field is strictly necessary for a feature that cannot be achieved with existing fields. If a schema change is required, provide the migration in a separate `schema-changes.md` file explaining what was added and why, so it can be reviewed before running.

Check the existing Prisma schema before writing any query — do not assume field names.

### Mobile-First UI

All new screens must work on a 390px wide mobile browser (iPhone 14 viewport) without horizontal scroll. Use the existing component library and design tokens already in the project. Do not introduce new UI libraries.

Specific mobile UI requirements:
- Tap targets minimum 44px height
- Showing code input: large digit boxes (styled like an OTP input), easy to type on mobile keyboard
- Outcome selection buttons: full-width, stacked, minimum 56px height each — not a dropdown
- Document viewer: inline lightbox, not a new browser tab
- Calendar day cells: large enough to tap accurately on mobile
- Action buttons (Approve/Reject, Start Showing, Verify Code): sticky at bottom of screen on mobile so they are always reachable without scrolling

### State Management

Use React Server Components for data fetching where possible. Use server actions or API routes for mutations. Do not introduce a global client-side state library unless one already exists in the project.

### Notifications

When approval/rejection/outcome events occur, trigger the existing notification system (push + SMS + in-app). Do not build a new notification system — find the existing notification utility/service in the codebase and call it.

### Audit Trail

Every state-changing action must record:
- Actor ID (SubCity Admin user ID)
- Action type
- Timestamp
- Previous state
- New state
- Optional notes (rejection reason, reschedule reason)

Store these in an audit log table or the existing audit mechanism in the project.

---

## Execution Order

Work through the features in this order. Complete and verify each before moving to the next. Do not scaffold all files at once and leave them incomplete.

1. Broker Application Review (read + approve/reject)
2. Broker Listing Approval (read + approve/reject)
3. Schedule Calendar — month view + daily detail + block/unblock
4. Showing Execution — start + code verify + outcome
5. Reschedule flow
6. Deal Closure Form

For each feature:
a. Read the existing relevant schema models and existing components before writing anything
b. Build the API route(s) with Zod validation
c. Build the page/component(s)
d. Wire data fetching
e. Test the mobile layout at 390px width in browser devtools before marking complete

---

## What Not to Do

- Do not create a separate app or separate Next.js project — extend the existing Partner Portal
- Do not duplicate existing components — check `/components` and reuse
- Do not hardcode user IDs, subcity IDs, or any environment-specific values
- Do not modify the public consumer app codebase
- Do not change existing broker-facing routes or components unless a fix is necessary for a directly related bug
- Do not install new npm packages without first checking if the need can be met by an already-installed package
- Do not write `any` types — all new code must be fully typed

---

## Output Expected From You

At the end of each feature, provide a brief completion report:
- Files created or modified
- API routes added
- Any schema changes made (with justification)
- Any assumptions made where the spec was ambiguous
- Any blockers or unresolved issues

Flag any issue rather than silently working around it. If something in the existing codebase conflicts with a requirement, stop and report it rather than guessing.