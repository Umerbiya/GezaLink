> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Call Center Deep Audit Report (September 22, 2026)

Executive audit of the GezaLink Call Center architecture, features, workflows, state management, code complexity, and redundant implementations.

---

## 1. Executive Summary & Core Philosophy

The Call Center application within GezaLink (`apps/portal/src/app/[locale]/admin/call-center` & `packages/api/src`) manages the end-to-end lifecycle of property inquiries, lead qualification, owner availability checks, showing scheduling, and post-showing offer assistance.

**Key Goal of this Audit**:
Identify over-engineering, unnecessary complexity, duplicate code paths, missing features, and state mismatches, while defining a simplified target architecture that minimizes agent context-switching and reduces codebase bloat.

---

## 2. Step-by-Step Feature & Workflow Analysis

```mermaid
flowchart TD
    A["1. Inbound Request<br/>(Contact Attempt)"] --> B["2. Lead Qualification<br/>(Tenant Requirements)"]
    B --> C{"3. Check Availability<br/>(Lister Outreach)"}
    C -- "Available" --> D["4. Schedule Showing<br/>(Field Rep Slot)"]
    C -- "Not Available" --> E["Listing Status Change<br/>(Archive Lead & Property Swap)"]
    C -- "Unreachable" --> F["Lister Chase Flag<br/>(Pending Follow-up)"]
    D --> G["5. Post-Showing / Offer On Behalf<br/>(Submit / Respond to Offer)"]
```

### **Step 1: Inbound Request Intake & Conversion**
- **Routes**: `/admin/call-center` & `/admin/call-center/[attemptId]`
- **Components**: [ContactAttemptQueue.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/ContactAttemptQueue.tsx), [ContactAttemptDetail.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/ContactAttemptDetail.tsx)
- **API Module**: [contact-attempts.ts](file:///home/umer/Desktop/GezaLink/propertylink/packages/api/src/contact-attempts.ts)
- **Workflow**:
  1. Tenant clicks "Call GezaLink" on property page; backend creates `ContactAttempt`.
  2. Call center agent sees attempt in queue, verifies incoming caller phone (`verifyCallerPhoneMatch`), and views property details.
  3. Agent converts attempt to formal `Lead` entity via `convertAttemptToLead` or rejects non-viable attempts.

### **Step 2: Lead Qualification**
- **Route**: `/admin/call-center/lead/[leadId]` (Tab 1: Qualify)
- **Components**: [LeadWorkflow.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/LeadWorkflow.tsx), [LeadQualification.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/LeadQualification.tsx)
- **API Module**: [leads.ts](file:///home/umer/Desktop/GezaLink/propertylink/packages/api/src/leads.ts)
- **Workflow**:
  1. Agent updates tenant contact details, desired move-in date, occupant count, verified budget status, and notes.
  2. Marking status as `qualified` unlocks Tab 2 (Check Availability).

### **Step 3: Availability Verification & Listing Status Control**
- **Route**: `/admin/call-center/lead/[leadId]` (Tab 2: Check Availability)
- **Component**: [AvailabilityStep.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/AvailabilityStep.tsx)
- **API Module**: [availability.ts](file:///home/umer/Desktop/GezaLink/propertylink/packages/api/src/availability.ts)
- **Workflow**:
  1. Agent calls Property Lister (Owner/Broker) displayed on the contact card.
  2. **Option 1 — Available**: Sets `is_available = true` and auto-advances the workflow tab directly to **Schedule**.
  3. **Option 2 — Not Available**: Opens modal to set precise listing status (`rented_outside`, `sold_outside`, `unavailable`, `temporarily_closed`, `closed`, `expired`), updates listing status in DB, archives lead, and suggests similar active properties for lead swapping.
  4. **Option 3 — Unreachable**: Marks lister follow-up flag for later outreach without closing the lead.

### **Step 4: Showing Scheduling**
- **Routes**: `/admin/call-center/lead/[leadId]` (Tab 3: Schedule) & standalone routes `/schedule` and `/reschedule`
- **Components**: [ScheduleStep.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/ScheduleStep.tsx), [SchedulingView.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/SchedulingView.tsx)
- **API Module**: [scheduling.ts](file:///home/umer/Desktop/GezaLink/propertylink/packages/api/src/scheduling.ts)
- **Workflow**:
  1. Agent queries available calendar slots for field reps serving the listing's sub-city.
  2. Locks selected slot, creates showing request, and transitions lead status to `showing_scheduled`.

### **Step 5: Post-Showing & Offer Management**
- **Routes**: `/admin/call-center/lead/[leadId]` (Offer Panel) & `/admin/call-center/offers`
- **Components**: [OfferOnBehalfPanel.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/OfferOnBehalfPanel.tsx), [OfferAdvisorActions.tsx](file:///home/umer/Desktop/GezaLink/propertylink/apps/portal/components/call-center/OfferAdvisorActions.tsx)
- **API Module**: [offers.ts](file:///home/umer/Desktop/GezaLink/propertylink/packages/api/src/offers.ts)
- **Workflow**:
  1. Agent logs verbal consent and submits offer on tenant's behalf after a showing.
  2. Offer Advisor queue displays active offers prioritized by SLA status, allowing advisors to log outreach and push offers toward acceptance or counter-offer.

---

## 3. Deep Audit Findings

### 🔴 **A. Duplicate Implementations & Code Fragmentation**

1. **Fragmented Top-Level Route Queues**:
   - **Problem**: Call Center operators currently have 4 separate top-level route pages:
     - `/admin/call-center` (Inbound calls queue)
     - `/admin/call-center/ghost` (Stagnant offers queue)
     - `/admin/call-center/lister-verification` (Unresponsive owners queue)
     - `/admin/call-center/offers` (Offer advisor queue)
   - **Impact**: Forces agents to navigate away and switch routes constantly to monitor work.
   - **Simplification**: Merge all 4 queues into a single **Call Center Hub** (`/admin/call-center`) with unified tab filters (`Inbound Calls`, `Ghost Offers`, `Lister Chase`, `Offer Advisor`).

2. **Redundant Standalone Scheduling Routes**:
   - **Problem**: `/admin/call-center/lead/[leadId]/schedule` and `/admin/call-center/lead/[leadId]/reschedule` duplicate the `SchedulingView` UI already integrated into `ScheduleStep.tsx` inside `LeadWorkflow.tsx`.
   - **Impact**: Route switching disrupts the step-by-step workflow modal/view and causes unnecessary page reloads.
   - **Simplification**: Remove standalone `/schedule` and `/reschedule` sub-routes; handle all scheduling and rescheduling inline inside `LeadWorkflow.tsx`.

3. **Stale/Incorrect `revalidatePath` Calls**:
   - **Problem**: API functions across `contact-attempts.ts` and `offers.ts` contain hardcoded `revalidatePath('/dashboard/call-center')` calls. The route was renamed to `/admin/call-center`.
   - **Impact**: Server cache revalidation fails silently, leaving call center queues showing stale state until hard refresh.
   - **Simplification**: Fix all `revalidatePath` calls to target `/admin/call-center`.

---

### ⚡ **B. Unnecessary Complexity**

1. **Over-Engineered `ListerVerificationTask` Entity**:
   - **Problem**: Creating a dedicated database table (`ListerVerificationTask`), core helpers (`lister-verification-core.ts`), API layer (`lister-verification.ts`), and panel component (`ListerVerificationPanel.tsx`) solely to track unreachable property owners adds unnecessary database overhead and maintainability burden.
   - **Simplification**: Replace the separate entity with a simple field on `Lead` or `Listing` (e.g., `lister_unreachable_at: string | null`) and filter by this flag in the main Call Center queue.

2. **Fragmented Call & Activity Logging Tables**:
   - **Problem**: Agent call attempts, ghost offer follow-ups, lister contact logs, and offer advisor actions are stored in 4 different tables with duplicate schemas.
   - **Simplification**: Consolidate activity logs into a single lightweight table: `call_center_activity_logs (id, agent_id, lead_id, offer_id, action_type, outcome, notes, created_at)`.

---

### ⚠️ **C. State Management & Workflow Correctness**

1. **Duplicate Lead Creation vs. Active Offers**:
   - **Problem**: If a tenant submits a "Call GezaLink" request while already having an active offer on the same property, converting the contact attempt creates a redundant duplicate `Lead` entity.
   - **Fix**: Check for existing active leads/offers for `(tenant_id, listing_id)` during conversion; if found, attach the contact attempt directly to the existing lead instead of creating a duplicate.

2. **Availability Check & Listing Status Integration (Recently Resolved)**:
   - **Status**: Updated so that Option 1 ("Available") automatically triggers smooth transition to the Schedule tab, and Option 2 ("Not Available") opens a status picker enabling immediate update of listing status in the database.

---

### 💡 **D. Missing Essential Features**

1. **Unified Operator Workstation Dashboard**:
   - Agents currently lack an overview banner showing total calls handled today, pending callbacks, and SLA warnings across active offers.

2. **Call Outcome Logging Bar (No Phone Integration)**:
   - Phone numbers are plain `tel:` anchors. Agents cannot record call outcomes directly from the phone link (e.g. `No Answer`, `Busy`, `Left Voicemail`, `Call Connected`).

3. **Multi-Subcity & Priority Filtering**:
   - Operators cannot filter queues by sub-city or property type, making region-based agent distribution cumbersome.

---

### 🗑️ **E. Unnecessary / Redundant Features to Remove**

1. Standalone `/admin/call-center/lead/[leadId]/schedule` and `/reschedule` routes.
2. Separate `ListerVerificationTask` database table and associated API modules (`lister-verification.ts`, `lister-verification-core.ts`).
3. Legacy cache revalidation paths referencing `/dashboard/...`.

---

## 4. Recommended Action Matrix

| Feature / Component | Current Implementation | Proposed Target | Priority | Complexity Reduction |
| :--- | :--- | :--- | :--- | :--- |
| **Call Center Navigation** | 4 separate top-level sub-routes | Single Call Center Hub (`/admin/call-center`) with tabs | P0 | High (replaces 4 pages with 1) |
| **Showing Scheduling** | Inline tab + 2 standalone routes | Single inline step in `LeadWorkflow` | P1 | Medium (deletes 2 sub-routes) |
| **Lister Chase Entity** | Custom DB table & 3 code modules | Lead status flag (`lister_unreachable`) | P1 | High (deletes DB table & API) |
| **Call Activity Logs** | 4 distinct activity tables | Single unified `call_center_activity_logs` table | P2 | Medium (schema consolidation) |
| **Cache Invalidation** | Outdated `/dashboard/call-center` paths | Fixed `/admin/call-center` revalidation | P0 | Low (bug fix) |

---

## 5. Verification Plan

1. **Automated Build & Type Check**:
   - Run `pnpm --filter portal build` to verify no broken routes or missing props after route consolidation.
2. **Workflow Verification**:
   - Inbound call attempt -> Lead conversion -> Qualification -> Check availability (Available -> Schedule, Not Available -> Status change) -> Post-showing offer submission.
