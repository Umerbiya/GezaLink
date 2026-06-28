# Property Marketplace - AI Coding Agent Reference Document

## 1. Project Overview & Hierarchical Scope

This platform is a property marketplace for the sales and rental of various real estate assets (**House, Apartment, Condo, Commercial, and Land**). The business is launching initially in **Addis Ababa, Ethiopia**, with a scalable architecture designed for future expansion into other Ethiopian cities.

> [!NOTE]
> All financial transactions are currently processed manually via bank transfers. However, the database and state machine are architected to support automated online payments (via Telebirr, CBE Birr, Chapa, etc.) in the future.

### Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Mobile App** | React Native + Expo |
| **Web App** | Next.js 15 (App Router, Turborepo) |
| **Auth & Database** | Supabase (Postgres, Auth, Realtime) |
| **Media Storage** | Cloudflare R2 |
| **Caching** | Next.js Caching (CDN / Edge Cache) |

### Geographical & Administrative Hierarchy
Instead of a single flat administrative role, the platform utilizes a strict **Geographical Hierarchy** to scope data access, user management, and financial workflows.

```mermaid
graph TD
    SuperAdmin["Super Admin (Company)"]
    CityAdmin["City Admin (Addis Ababa, etc.)"]
    SubCityAdmin["SubCity Admin (Bole, Yeka, etc.)"]
    BrokersListings["Brokers / Direct Owners / Listings"]

    SuperAdmin -->|Manages Cities| CityAdmin
    CityAdmin -->|Manages SubCities| SubCityAdmin
    SubCityAdmin -->|Manages Operations & Deals| BrokersListings
```

### Business Role to Database Role Mapping

> [!NOTE]
> The schema models each business role as its own distinct `UserRole` enum value (rather than collapsing Super Admin/City Admin into one shared `admin`, or Direct Owner/Tenant into one shared `client`). This is more precise than earlier drafts of this document and is the canonical mapping going forward.

| Business Role | DB `UserRole` | Profile Extension Table | Scope & Representation |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `super_admin` | *(none — global, no extension table)* | Global system control and company configuration. |
| **City Admin** | `city_admin` | `CityAdminProfile` | Scoped to a specific city via `assigned_city_id`. Manages subcities and processes manual financial clearances. |
| **SubCity Admin** | `subcity_admin` | `SubCityAdminProfile` | Scoped to a specific subcity (e.g. Bole) via `assigned_sub_city_id`. Manages local listings, brokers, and leads. |
| **Broker** | `local_broker` | `LocalBrokerProfile` | Local delalas/brokers bound to a subcity via `primary_sub_city_id`, with a `tier` (`standard` / `verified` / `premium`) and `performance_rating`. |
| **Direct Owner** | `direct_owner` | *(none — uses base `Profile`)* | Property owners listing assets directly without brokers. |
| **Tenant / Prospect** | `tenant` | *(none — uses base `Profile`)* | App users searching, requesting showings, and submitting applications. |

Every role lives on the shared `Profile` table (`id` is a manual FK to Supabase's `auth.users.id`), with admin/broker roles additionally extending into their own one-to-one profile table for role-specific fields (bank details, assigned scope, tier, etc.).

---

## 2. Actor Roles & Detailed Use Cases

### 2.1. Super Admin (System Owner / Company)
The highest authority in the system. Responsible for global configuration, macro-management, and platform health.
* **Hierarchy Management**: CRUD operations for Cities and SubCities. Create and manage City Admin and SubCity Admin accounts.
* **Global Settings**:
  * Set the **Anti-Leakage Threshold** (`anti_leakage_threshold_etb` in `SystemConfiguration`) — the price point above which direct contact links are hidden and the lead-capture form is required (see §2.6.1).
  * Set the **Platform Commission Percentage** (`company_commission_percentage` in `SystemConfiguration`) applied to closed transactions.
  * **Dynamic Commission Percentile Split**: Configure the per-`ListingSource` commission percentages across the tiers (Company, City Admin, SubCity Admin, and Broker) via `CommissionSetting` — one row per `ListingSource`:
    * **`owner_self_listed`**: Split when a listing is closed directly by a Direct Owner without a broker.
    * **`subcity_admin_sourced`**: Split when a SubCity Admin sources the deal directly with no broker involved.
    * **`premium_broker_sourced`**: Favorable commission rate split to incentivize Premium-tier brokers.
    * **`standard_broker_sourced`**: Standard baseline split for Standard/Verified-tier brokers.
* **System Oversight**: Monitor global system traffic, run spam detection protocols, and manage system-wide reports/complaints submitted by tenants.

### 2.2. City Admin (Regional Finance & Management)
Responsible for complete operational and financial oversight of everything beneath their assigned City.
* **Complete Management Control**: Full CRUD capabilities for all SubCity Admins, Brokers, Listings, and Direct Owners within their designated city.
* **Lead Oversight**: View and manage all tenant applications submitted within their city.
* **Financial & Invoice Verification**: Act as the primary financial clearinghouse. Receives manual commission payments via bank transfer from tenants/owners into a City-level bank account (`CityAdminProfile.bank_account_number`), verifies transfers, and manually processes payouts down the chain via `PayoutRequest` records.

### 2.3. SubCity Admin (On-the-Ground Operations)
Localized manager focusing on driving deals, approving content, and maintaining local contact channels. Maps to the `subcity_admin` role and `SubCityAdminProfile`.
* **Local Management**: Register and manage brokers operating within their subcity. CRUD and approve/reject standard listings belonging to their subcity.
* **SubCity Routing Configuration**: Configure a SubCity Phone Number (`SubCityAdminProfile.subcity_phone_number`). This dynamically routes tenant WhatsApp and Telegram click-to-chat links directly to this subcity's local administrative staff.
* **Lead Intake**: View incoming `Lead` records for local listings, including real-time delivery as they're submitted (see §2.6) and SLA tracking (`sla_due_at`, `sla_breached`) for response time.
* **Deal Closure Initiation**: Submit the "Deal Closed" form, which creates a `ListingTransaction` and signals a successful transaction to kick off the manual invoicing pipeline (§3).

### 2.4. Brokers (`local_broker`)
Real estate professionals bound to a specific SubCity via `LocalBrokerProfile.primary_sub_city_id`, managed by a specific SubCity Admin via `managed_by_subcity_admin_id`.
* **Badges & Privileges** (`LocalBrokerProfile.tier`, enum `BrokerTier`):
  * *Standard* (`standard`): Listings go through normal SubCity Admin manual approval.
  * *Verified* (`verified`): Listings are automatically approved (no SubCity Admin manual check required).
  * *Premium* (`premium`): Listings are automatically approved and they receive a better commission rate via the `premium_broker_sourced` row in `CommissionSetting`.
* **Performance Rating**: Every broker carries a `performance_rating` (1.00–5.00), updated by application logic after each closed deal — this is the schema's mechanism for tracking the lead-to-close trust signal described in §6.7, alongside the `compliance_flag` boolean for brokers under review.
* **Listing Management**: Create, update, and manage their listings (`Listing.local_broker_id`).
* **Listing Lifecycle (30/60 Rule)**: Brokers must renew their active listings every 30 days (`Listing.last_renewed_at`). If not renewed within 30 days, a cron job sets `Listing.is_demoted = true`, pushing it to the bottom of search results — this is a **boolean flag**, not a `ListingStatus` transition. If unrenewed for 60 days, the system soft-deletes the listing (`Listing.deleted_at` is set; the row is never hard-deleted).
* **Boost Feature**: Brokers can request a `ListingBoostRecord` to place a listing in the "Featured Listings" section for a fixed `duration_days` (default 7), after which `is_boosted` reverts to `false` on expiry.
* **Financials**: View `PayoutRequest` history and status (`pending`/`approved`/`rejected`/`settled`) for their commissions.

### 2.5. Direct Owner (`direct_owner`)
Property owners managing their assets without a broker, using the base `Profile` with no extension table.
* **Listing Management**: Create, update, and manage their independent property listings (`Listing.owner_id`) within their respective subcity.
* **Listing Lifecycle (30/60 Rule)**: Owners must renew active listings every 30 days (flagged via `is_demoted` if unrenewed) and face soft-deletion (`deleted_at`) at 60 days of inactivity — identical mechanics to §2.4, just without the broker's tier/commission implications.
* **Ownership Verification**: On listing creation, the owner must attach an ownership verification document. This is tracked as an `OwnershipVerification` row (one per submission attempt, supporting resubmission after rejection) rather than a single field on `Listing` — the current state is always the latest row by `created_at`, and `Listing.ownership_verification_status` should be kept in sync as a denormalized read of that latest row.
* **Boost Feature**: Owners can request a `ListingBoostRecord` exactly like brokers (§2.4) to place their property in "Featured Listings".

### 2.6. Tenant (Dynamic Routing & Lead Leakage Prevention Logic)

* **Browsing**: View approved, active, and boosted listings.

* **Contact / Lead Workflow (Critical Security Rule - Anti-Leak Protocol)**:

```mermaid
flowchart TD
    Start([Tenant views Listing]) --> CheckPrice{Listing Price below anti_leakage_threshold_etb?}
    CheckPrice -->|Yes| ShowDirect[Show WhatsApp/Telegram links of Owner/Broker]
    CheckPrice -->|No| HideDirect[Direct Contact Links Hidden/Locked]

    HideDirect --> ClickAgent["Tenant clicks 'Contact Agent' button"]
    ClickAgent --> Modal[Inline Application Form Modal Opens]
    Modal --> AutoFill{Auth State?}
    AutoFill -->|Guest| LocalFill[Auto-fill from localStorage]
    AutoFill -->|Signed In| DBFill[Auto-fill from verified Supabase Profile]
    LocalFill --> FillApp[Tenant completes/edits form fields]
    DBFill --> FillApp
    FillApp --> AcceptTC[Mandatory T&C checkbox: legal & financial penalties for bypass]
    AcceptTC --> Submit[Submit Application — creates Lead row]
    Submit --> SaveLocal[Save Name/Phone/Email to localStorage for future auto-fill]
    Submit --> RouteAdmin[Push Lead to assigned SubCity Admin dashboard in real time]
    Submit --> UnlockLinks[Unlock SubCity WhatsApp/Telegram redirect links for Tenant]
    UnlockLinks --> AuthPrompt["Post-submit intercept: 'Sign in to track this application'"]
    AuthPrompt -->|Tenant signs in| LinkHistory[Backend links past guest leads by phone/email to new account]
    AuthPrompt -->|Tenant dismisses| End([Tenant proceeds as guest])
```

#### 2.6.1. The High-Value Lead Trigger
When a tenant views a listing priced **at or above** the `anti_leakage_threshold_etb` (in `SystemConfiguration`), direct broker/owner routing is blocked. Clicking the prominent **"Contact Agent"** button opens an inline application form modal — no full account sign-up is required to proceed.

#### 2.6.2. The Frictionless Form
The modal collects only what's needed to qualify and route the lead, persisted as a `Lead` row on submission:
* **Full Name** (Required) → `Lead.prospect_name`
* **Phone Number** (Required; validated against Ethiopian carrier number patterns) → `Lead.prospect_contact`
* **Email Address** (Optional) → not currently a distinct field on `Lead`; see §6.8 for the schema gap this creates
* **"Allow Direct Call"** (Toggle switch) → not currently a distinct field on `Lead`; see §6.8
* **Notes / Questions** (Text area) → `Lead.message`
* **Mandatory T&C Checkbox** (Required; links to platform rules and clearly states the legal and financial penalties for bypassing the marketplace) → `Lead.tc_accepted_at`

#### 2.6.3. AI Smart Auto-Fill (Browser Caching)
On submission, the frontend persists the tenant's Name, Phone, and Email to the browser's `localStorage` (`kiraylink_guest_contact_info`). If the same guest opens the "Contact Agent" form on a different listing later, the form instantly auto-fills from this cache — no backend session required.

#### 2.6.4. The Reveal & Routing
Once the form is submitted:
* The system immediately reveals the WhatsApp and Telegram click-to-chat links mapped to that listing's SubCity Admin (`Lead.assigned_subcity_admin_id`).
* The lead is pushed in real time to the SubCity Admin's dashboard (and surfaced to the City Admin per §2.2), with `Lead.status` starting at `new` and moving to `unlocked` once contact links are revealed.
* A **2-hour SLA** begins (`Lead.sla_due_at`); if the SubCity Admin hasn't responded in time, `sla_breached` is set and `escalated_at` is recorded for City Admin visibility.
* If **"Allow Direct Call"** was toggled on, the lead should be flagged with a high-priority **"Call Now"** badge for the agent (see §6.8 for the schema field this needs).

#### 2.6.5. Post-Submission Auth Intercept (Guest → Account Conversion)
Immediately after a guest's successful submission — directly above the now-unlocked WhatsApp/Telegram links — a prompt appears:

> "Application Sent! Want to track the status of this application and save your info? Sign in with your Phone or Email now."

* **If the tenant signs in**: they're routed to the OTP/Email auth flow (§2.6.7) and, on success, redirected back to exactly where they were.
* **Historical Adoption (the Sync)**: during that redirect, a backend process scans `ShowingRequest` rows for any matching the tenant's phone or email and populates `ShowingRequest.client_id` with the newly authenticated `Profile.id`. Note: a `Lead` itself has no `user_id`/`client_id` column — it carries an optional `authenticated_prospect_id` if the prospect was already logged in at submission time. The retroactive linking described here applies to the downstream `ShowingRequest` created once a `Lead` progresses to a scheduled showing, not to the `Lead` row itself; see §6.8 for the gap this creates if a tenant never schedules a showing.
* **If the tenant dismisses the prompt**: they continue browsing as a guest with no loss of functionality.

#### 2.6.6. Dual-Engine Authentication
To serve both the local Ethiopian market and the international diaspora, authentication runs on two parallel paths via **Supabase**:
* **Locals**: Phone number sign-in verified via a **4-digit SMS OTP**, routed through local Ethio Telecom-compatible gateways (e.g. SMSEthiopia, Africa's Talking) to keep delivery costs minimal.
* **Foreigners / Diaspora**: Email sign-in verified via **Supabase Magic Link** or a standard password.

#### 2.6.7. Features Unlocked Upon Login
Guests can use the platform anonymously, but logging in transitions the user into a **"Power User"** state with a persistent dashboard:
* **Cross-Device Sync**: Favorites and applications are saved to the database and accessible from any phone or computer.
* **Application Tracking**: A real-time timeline of all requested properties and their current status (`Pending`, `Reviewed`, `Rejected`).
* **Completed Deals History**: A ledger of finalized rental/sales contracts tied to their identity.
* **Verified Auto-Fill**: Application forms populate directly from the verified backend `Profile`, ensuring data accuracy.

#### 2.6.8. Hybrid "Lazy Auth" Logic
The platform avoids forcing a "Sign Up" wall by using a hybrid cache-to-database strategy across two flows:

**A. Favorites Logic (❤️ Button)**
* **Guest (not signed in)**: Tapping favorite saves the `listing_id` to `localStorage` (`kiraylink_guest_favorites`). Visible on the current device's "Favorites" tab only.
* **Signed in**: Tapping favorite should write the record directly to a `UserFavorite` table.
* **The Sync Event**: When a guest subsequently logs in, the frontend intercepts the successful authentication event, reads the `localStorage` favorites array, bulk-inserts those listings into `UserFavorite`, then clears the local cache.

> [!WARNING]
> **Schema gap**: no `UserFavorite` model currently exists in the Prisma schema. This entire flow has nowhere to persist server-side once a tenant signs in. See §6.8 for the model definition needed before this feature can be implemented.

**B. Application Form Auto-Fill Logic**
* **Guest (not signed in)**: The form reads `kiraylink_guest_contact_info` from `localStorage`; if the guest applied to a different listing previously, Name/Phone/Email auto-fill into the new form.
* **Signed in**: The frontend ignores `localStorage` entirely and pulls Name/Phone/Email directly from the authenticated Supabase `Profile`, rendering fields as pre-verified.

**The End-to-End "Contact Agent" Sequence** (ties §2.6.1–2.6.8 together):
1. **Form Display & Auto-Fill** — Tenant clicks "Contact Agent"; system checks auth state and auto-fills from `Profile` (signed in) or `localStorage` (guest).
2. **Anonymous Submission Execution** — Guest submits; a `Lead` row is committed to the database keyed by `prospect_contact` (phone number), and contact details are cached to `localStorage` for future auto-fills.
3. **Post-Submit Auth Intercept** — WhatsApp/Telegram links reveal instantly; the sign-in prompt from §2.6.5 appears above them.
4. **Seamless Authentication Return** — If the tenant signs in, they're routed through OTP/Email auth and redirected back to their original location.
5. **Historical Adoption (the Sync)** — On that redirect, the backend links any matching `ShowingRequest` rows (by phone/email) to the new `Profile.id` via `client_id`, per the caveat noted in §2.6.5.

---

### 2.7. Lease Renewals & Dispute Resolution (Schema-Driven, Previously Undocumented)

These two subsystems exist in the schema but were not described in earlier drafts of this document. Both extend the platform's lifecycle well past "deal closed."

#### 2.7.1. Lease Contract & Renewal Engine
When a **rental** `ListingTransaction` closes, the system should automatically create a `LeaseContract` row:
* `lease_start` / `lease_end` define the rental term.
* `renewal_due_at` is set to `lease_end − 60 days` at creation time.
* A renewal cron job should run: **WHERE** `renewal_due_at <= NOW()` **AND** `renewal_status = 'upcoming'` → notify the tenant and closing SubCity Admin, then set `renewal_status = 'notified'`.
* The SubCity Admin (`closing_subcity_admin_id`) is responsible for following up; on successful renewal, `renewal_status → renewed`. If the lease lapses with no action, `renewal_status → lapsed`.
* This effectively gives the platform a second commission touchpoint on every rental — each renewal is an opportunity to re-engage the same tenant, SubCity Admin, and (if applicable) broker, and should be considered in future commission-on-renewal business decisions.

#### 2.7.2. Dispute Resolution
A `Dispute` can be opened against a `ShowingRequest` — most commonly when `is_suspicious_bypass` is flagged (§2.6, Anti-Leak Protocol) or when a tenant/owner contests a commission claim.
* Opening a dispute sets a `frozen_amount` and writes a `dispute_hold` entry to `TransactionLedgerEntry`, preventing that money from being paid out while under review.
* Resolution (`DisputeResolution`) can go one of three ways: `refunded_to_tenant`, `released_to_platform`, or `split` — each should write a corresponding `dispute_release` ledger entry once resolved, with `resolved_by_id` and `resolved_at` recorded for accountability.
* This is the concrete technical backbone behind the "legal repercussions" language shown to tenants in the Anti-Leak T&C checkbox (§2.6.2) — it's not just a warning, there's an actual fund-freezing mechanism behind it.

---

## 3. Commission & Invoice Lifecycle (State Machine)

> [!NOTE]
> Earlier drafts of this document described invoice state living as `Pending`/`Unpaid`/`Approved`/`Completed` fields directly on the deal. The schema instead models this as one `PayoutRequest` row **per payee per transaction** (`payout_type`: `broker` / `subcity_admin` / `city_admin` / `company`), each with its own `PayoutStatus` (`pending` / `approved` / `rejected` / `settled`). The schema's vocabulary is the canonical one going forward — the phases below describe the same business process using the actual field names.

The invoice lifecycle involves rigorous state transitions across the parties owed money (Broker, SubCity Admin, City Admin, Company) when a deal is completed.

### Phase 1: Deal Submission
1. SubCity Admin completes a transaction and submits the **Deal Closed Form**, creating a `ListingTransaction` row (`closing_price`, `closed_at`, `executed_by_id`, denormalized `listing_source`).
2. The system generates a `PayoutRequest` per payee owed a share of the commission (Broker, SubCity Admin, City Admin, Company), each with `status = pending`.
3. A corresponding `TransactionLedgerEntry` of type `commission_credit` is inserted per recipient, recording the absolute ETB amount owed — this is the immutable audit trail; `PayoutRequest.status` is the mutable workflow state.

### Phase 2: Payment Verification
1. The Tenant/Owner manually transfers the total commission money to the City Admin's designated bank account (`CityAdminProfile.bank_account_number`).
2. City Admin manually verifies the incoming bank wire, typically recorded as a `Payment` row (`channel = bank_transfer`, `status` moving `pending → confirmed`).
3. City Admin clicks **Approve Deal** in the system.
4. The system updates the relevant `PayoutRequest` rows: Broker's and SubCity Admin's `status → approved` (platform now formally owes them money); the City Admin's own `PayoutRequest` (representing the company's retained share) can also move to `approved` at this point, since the funds have been verified as received.

### Phase 3: Payout Execution
1. City Admin manually transfers the commission share to the Broker via bank transfer, then marks that `PayoutRequest.status → settled` and records `bank_reference_id` + `resolved_at`/`resolved_by_id`.
2. City Admin manually transfers the commission share to the SubCity Admin via bank transfer, then marks that `PayoutRequest.status → settled` the same way.
3. Each settlement should also insert a `TransactionLedgerEntry` of type `payout_debit` so the ledger reflects cash actually disbursed, distinct from the `commission_credit` recorded at Phase 1.

### Invoice State Transitions (PayoutRequest.status per payout_type)

| Stage | Trigger Action | `broker` PayoutRequest | `subcity_admin` PayoutRequest | `city_admin` / `company` PayoutRequest |
| :--- | :--- | :--- | :--- | :--- |
| **Initial Creation** | SubCity Admin submits Deal Closed Form → `ListingTransaction` created | `pending` | `pending` | `pending` |
| **City Verification** | City Admin confirms bank receipt & clicks Approve | `approved` | `approved` | `approved` |
| **Broker Payout** | City Admin manually pays Broker & marks settled | `settled` | `approved` | `approved` |
| **SubCity Payout** | City Admin manually pays SubCity Admin & marks settled | `settled` | `settled` | `approved` |

> [!IMPORTANT]
> `PayoutStatus` also includes a `rejected` value with no equivalent in the original prose flow — use this when a City Admin disputes or declines a payout (e.g. a broker's compliance flag is raised, per §2.4) rather than leaving it stuck in `pending`. See §6.1 for idempotency requirements on these transitions, and §6.5 for validating that the underlying `CommissionSetting` percentages sum to 100% before any `PayoutRequest` is generated.

---

## 4. Key Database Model Mapping

### 4.1. Identity & Hierarchy
* **`Profile`**: Main account containing `role` (`UserRole`) and `identity_verification_status`. Soft-deleted via `deleted_at` (PII anonymization, never hard-deleted) and the source of truth for Verified Auto-Fill (§2.6.7) once a tenant is authenticated.
* **`City`** / **`SubCity`**: The two geographic scoping levels referenced throughout §1 and §5.1, with `SubCity.city_id` enforcing the hierarchy.
* **`CityAdminProfile`**: Maps to **City Admin**, with `assigned_city_id` and bank details for the City-level clearinghouse account.
* **`SubCityAdminProfile`**: Maps to **SubCity Admin**, with `assigned_sub_city_id`, `subcity_phone_number` (WhatsApp/Telegram routing), and its own bank details.
* **`LocalBrokerProfile`**: Maps to **Brokers**, with `primary_sub_city_id`, `managed_by_subcity_admin_id`, `tier` (`BrokerTier`), and `performance_rating`.

### 4.2. Listings & Verification
* **`Listing`**: Core marketplace item with `sub_city_id`, `status` (`ListingStatus`), and `listing_source` (`ListingSource`, immutable post-creation). Demotion/soft-deletion are tracked as boolean flags (`is_demoted`, `deleted_at`), **not** `ListingStatus` values — see §5.3. Media assets live in **Cloudflare R2**; the row holds object references/URLs, not binary data.
* **`PropertyMetadata`**: One-to-one extension of `Listing` for structured attributes (bedrooms, amenities, `utilities_status` JSON) used in search filtering.
* **`OwnershipVerification`**: One row per ownership-document review attempt on a `Listing` (supports resubmission after rejection); the latest row by `created_at` is the current state. Includes `document_hash` for tamper detection.
* **`IdentityVerification`**: The equivalent review trail for a `Profile`'s personal identity documents — distinct from `OwnershipVerification`, which verifies asset ownership rather than who the person is.
* **`ListingMedia`**: Per-photo records with `watermark_status` and `upload_source` (`company_photographer` vs `owner_upload`) — not previously documented; relevant if a company photographer workflow is part of the listing-quality strategy.
* **`ListingBoostRecord`**: One row per Boost purchase/request, with `duration_days` (default 7) and `expires_at` — this is the schema's answer to the Boost-duration gap raised in §6.6.

### 4.3. Leads & Showings
* **`Lead`**: Created on "Contact Agent" form submission (§2.6.2). Fields: `prospect_name`, `prospect_contact`, `message`, `tc_accepted_at`, `assigned_subcity_admin_id`, plus SLA tracking (`sla_due_at`, `sla_breached`, `escalated_at`). See §6.8 for fields the form in §2.6.2 implies but the schema doesn't yet have (email, "Allow Direct Call").
* **`ShowingRequest`**: Created once a lead progresses to a scheduled property visit; anchors the platform's commission claim (`commission_claim_sent_at`) and tracks bypass risk (`is_suspicious_bypass`, `bypass_note`). Linked back to its originating `Lead` via `lead_id`. This is also the table targeted by the **Historical Adoption sync** (§2.6.5) via `client_id`. Note: the schema does not currently have a `verification_code`/OTP field on this model — confirm whether showing-confirmation OTPs are in scope or whether `client_confirmed`/`owner_confirmed` booleans are the intended mechanism.
* **`Dispute`**: One-to-one with a `ShowingRequest`; freezes a `frozen_amount` pending resolution (`DisputeResolution`: `refunded_to_tenant` / `released_to_platform` / `split`). This is the schema's concrete enforcement mechanism behind the Anti-Leak Protocol's "legal repercussions" language in §2.6.2 — not previously documented.

### 4.4. Transactions, Commissions & Payouts
* **`ListingTransaction`**: Records closed deals — `closing_price`, `closed_at`, `executed_by_id`, and a denormalized copy of `listing_source` (intentional, so the commission split used at close time remains auditable even if the listing is edited later).
* **`CommissionSetting`**: One row per `ListingSource`, holding the four percentage splits (`broker_share_percentage`, `subcity_admin_share_percentage`, `city_admin_share_percentage`, `company_share_percentage`). This is where the Super Admin's "Dynamic Commission Percentile Split" (§2.1) is actually configured. See §6.5 for the missing sum-to-100 constraint.
* **`TransactionLedgerEntry`**: Immutable, append-only. One row per money movement (`LedgerEntryType`: `commission_credit` / `payout_debit` / `adjustment` / `dispute_hold` / `dispute_release`). `transaction_id` is nullable to allow standalone administrative `adjustment` entries not tied to a specific deal — this is intentional, not a data-integrity gap.
* **`PayoutRequest`**: The actual implementation of the §3 invoice lifecycle — one row per payee per transaction, with `PayoutStatus` (`pending` / `approved` / `rejected` / `settled`) and `payout_type` (`broker` / `subcity_admin` / `city_admin` / `company`).
* **`Payment`**: One row per payment attempt (manual bank transfer or future Telebirr/Chapa), with an `idempotency_key` to prevent duplicate-credit on retry — this directly satisfies the idempotency concern raised in §6.1, though currently only at the `Payment` level, not yet on `PayoutRequest` transitions themselves.

### 4.5. Leases & Renewals (previously undocumented)
* **`LeaseContract`**: Auto-created when a rental `ListingTransaction` closes. `renewal_due_at` is set to `lease_end − 60 days` on creation, driving a renewal reminder cron (`RenewalStatus`: `upcoming` / `notified` / `renewed` / `lapsed`). This entire rental-renewal subsystem was not previously described anywhere in this document — see §2.7 (new).
* **`LegalDocument`**: Metadata + storage reference (file bytes in object storage) for `owner_authorization`, `lease_agreement`, and `title_deed` documents, with a `file_hash` for tamper detection — if a signed document's stored hash no longer matches the file on disk, that's fraud evidence at dispute time.

### 4.6. Trust, Audit & Notifications (previously undocumented)
* **`AuditLog`**: Generic append-only audit trail (polymorphic via `entity_type`/`entity_id`) covering every sensitive action (`AuditAction`: status changes, payout edits, admin overrides, bypass flags, verification decisions, etc.). This is the schema's direct answer to the City-Admin-honesty concern raised in §6 — every manual financial action a City Admin takes should write an `AuditLog` row.
* **`NotificationLog`**: Tracks every outbound SMS/WhatsApp/Telegram/in-app message before dispatch, with delivery status and retry machinery (max 3 attempts, then `alert_sent` to Super Admin). Covers OTP codes, renewal reminders, commission-claim pings, and bypass alerts.
* **`InAppNotification`** / **`PushSubscription`**: In-app notification center and web-push subscription storage, supporting the mobile/web notification experience.
* **`SavedSearch`**: Stores a tenant's saved search filters (`Json`) with `last_notified_at`, enabling a "notify me when matching listings appear" feature — entirely new functionality not previously scoped in this document.

### 4.7. Configuration
* **`SystemConfiguration`**: Singleton settings row (`id = "GLOBAL_SETTINGS"`) containing `anti_leakage_threshold_etb` (the field previously referred to in this document as `free_tier_price_threshold_etb` — names have been reconciled to match the schema) and `company_commission_percentage`.

### 4.8. Schema gap: `UserFavorite`
No `UserFavorite` model exists yet. Required to implement §2.6.8.A (signed-in favorites + guest-to-account sync). Suggested minimal shape:
```prisma
model UserFavorite {
  id         String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  profile_id String   @db.Uuid
  profile    Profile  @relation(fields: [profile_id], references: [id], onDelete: Cascade)
  listing_id String   @db.Uuid
  listing    Listing  @relation(fields: [listing_id], references: [id], onDelete: Cascade)
  created_at DateTime @default(now()) @db.Timestamptz(6)

  @@unique([profile_id, listing_id])
  @@index([profile_id])
  @@map("user_favorites")
  @@schema("public")
}
```

---

## 5. Key Implementation Notes for AI Agent

### 5.1. Data Isolation & Query Scoping
* **SubCity Admins (`subcity_admin`)**: All queries must strictly filter by `sub_city_id` (via `SubCityAdminProfile.assigned_sub_city_id`). They must never have read or write access to data where `sub_city_id` does not match their session profile.
* **City Admins (`city_admin`)**: All queries must filter by `city_id` (via `CityAdminProfile.assigned_city_id` → `SubCity.city_id`), allowing them access across all underlying subcities belonging to that city.
* **Super Admins (`super_admin`)**: Unscoped — global read/write across all cities and subcities.

### 5.2. Dynamic Commission Logic
Commission calculations must branch depending on `Listing.listing_source` (`ListingSource`: `owner_self_listed` / `subcity_admin_sourced` / `standard_broker_sourced` / `premium_broker_sourced`), looking up the matching `CommissionSetting` row. Regardless of the dynamic variables, the system must validate:
$$\text{Company \%} + \text{City Admin \%} + \text{SubCity Admin \%} + \text{Broker (if applicable) \%} = 100\%$$
See §6.5 for enforcing this as a hard constraint rather than just an application-layer convention.

### 5.3. Listing Cron Jobs
Implement scheduled tasks (CRON) to evaluate `Listing.last_renewed_at` timestamps:
* **WHERE** `last_renewed_at < NOW() - INTERVAL '30 days'` $\rightarrow$ set `is_demoted = true` (a boolean flag pushing the listing to the bottom of search results — this does **not** change `ListingStatus`).
* **WHERE** `last_renewed_at < NOW() - INTERVAL '60 days'` $\rightarrow$ set `deleted_at = NOW()` (soft-delete; never hard-delete or purge the row, per the model's retention comment).
* On renewal, clear `is_demoted = false` and update `last_renewed_at = NOW()`.

### 5.4. Next.js 15 Monorepo Environment Guidelines
> [!IMPORTANT]
> This codebase runs Next.js 15 App Router inside a Turborepo. There are breaking changes, deprecated Next.js APIs, and strict file convention requirements. Refer to `AGENTS.md` and read `node_modules/next/dist/docs/` before implementing any page routing or React server components.

### 5.5. Mobile App (React Native + Expo) Considerations
> [!IMPORTANT]
> The mobile client is built with **React Native + Expo**, sharing business logic with the Next.js web app where practical, but with platform-specific handling required for:
> * **Guest persistence**: `localStorage` is a browser-only API. On mobile, the equivalent guest caching (`kiraylink_guest_favorites`, `kiraylink_guest_contact_info`) must use Expo's `AsyncStorage` (or equivalent secure on-device storage) to replicate the same lazy-auth behavior described in §2.6.8.
> * **OTP delivery**: SMS OTP flows (§2.6.6) should use native OS auto-fill/auto-read of SMS codes where available (e.g. Android SMS Retriever, iOS code AutoFill) to minimize friction.
> * **Deep linking**: The "redirect back to exactly where they were" behavior (§2.6.5, step 4) requires Expo universal links / deep link routing to restore the tenant's prior screen state post-authentication, mirroring the web's URL-based redirect.

### 5.6. Media Storage (Cloudflare R2)
> [!IMPORTANT]
> All listing photos, ownership verification documents (§2.5), and other media assets are stored in **Cloudflare R2**, not in the application database or Supabase Storage. Application code should:
> * Generate signed/pre-signed upload URLs for direct client-to-R2 uploads (avoiding proxying large files through the API).
> * Store only the resulting R2 object key/URL on the relevant model (e.g. `Listing`, ownership verification fields).
> * Serve media through the CDN/edge cache layer (§5.7) rather than fetching directly from R2 on every request.

### 5.7. Caching Strategy (Next.js CDN / Edge Cache)
> [!IMPORTANT]
> Listing browse/search pages and media delivery should leverage **Next.js Caching (CDN / Edge Cache)** to keep the platform fast under the price-sensitive Addis Ababa market's mobile network conditions. Cache invalidation must be triggered on:
> * Listing approval/rejection (status change from SubCity Admin).
> * Listing renewal, demotion (30-day rule), or deletion (60-day rule) — see §5.3.
> * Boost activation/deactivation affecting "Featured Listings" ordering.

---

## 6. Risk & Edge Case Handling

These are gaps in the "happy path" flows described above that must be explicitly handled to avoid production bugs, financial discrepancies, or abuse. None of these change the core business logic in §1–§5 — they harden it.

### 6.1. Invoice State Machine Idempotency
The Phase 1–3 invoice flow (§3) describes single clean transitions, but City Admins will double-click, retry on slow connections, or open the same deal in two tabs.
* **Guard every transition** (`Approve Deal`, `Mark Broker Paid`, `Mark SubCity Paid`) with a check on the current `PayoutRequest.status` before applying the next one — e.g. only allow `pending → approved` if status is currently `pending`, never blindly set the target status.
* Wrap each transition in a **single database transaction** that updates `PayoutRequest.status` and inserts the corresponding `TransactionLedgerEntry` atomically — never write one without the other.
* `Payment` already has an `idempotency_key` for the inbound bank-transfer confirmation (§4.4) — extend the same pattern to `PayoutRequest` settlement actions, since that model currently has no equivalent safeguard against a retried "mark settled" call double-writing a `payout_debit` ledger entry.

### 6.2. Lead Form Abuse & Rate Limiting
The Anti-Leak application form (§2.6) is anonymous by design, which makes it a target for spam and fake-lead flooding (e.g. a competitor or bad actor submitting hundreds of bogus applications to bury real leads in a SubCity Admin's dashboard).
* **Rate-limit submissions** per device/IP and per phone number (e.g. max N applications per hour), independent of the Super Admin's global spam detection (§2.1) which operates at a higher, slower level.
* **Validate the phone number against Ethiopian carrier patterns** (already specified) *and* consider a lightweight OTP challenge on the lead form itself for listings above a higher secondary threshold, distinct from the full account-auth OTP (§2.6.6) — this keeps the form frictionless for genuine tenants while filtering bot submissions.
* Flag and visually de-prioritize (not silently delete) leads that fail soft checks, so SubCity Admins can still review them manually rather than losing a possibly-real lead to a false positive.

### 6.3. Guest Data Lifecycle (localStorage / AsyncStorage)
Guest contact info and favorites (§2.6.3, §2.6.8) are cached client-side indefinitely as currently specified, which has both UX and compliance implications under Ethiopia's Personal Data Protection Proclamation.
* **Set a TTL** on cached guest data (e.g. 90 days of inactivity) after which it's cleared automatically on next app load.
* **Provide an explicit "Clear my saved info" action** in guest-mode settings, separate from simply logging in.
* On the **Sync Event** (§2.6.8.A) and **Historical Adoption** (§2.6.5), clear the local cache only after confirming the backend write succeeded — never clear-then-write, or a failed sync silently loses the guest's data.

### 6.4. R2 Upload Reconciliation
Direct client-to-R2 uploads (§5.6) can fail partway: the file lands in R2 but the DB write referencing it fails, or vice versa (DB expects a file that was never actually uploaded).
* Treat the DB write of the object key as the **source of truth**; run a periodic reconciliation job that finds R2 objects with no matching DB reference (orphaned uploads to clean up) and DB references with no matching R2 object (broken media to flag for re-upload).
* For **ownership verification documents** specifically (§2.5), block listing approval if the reconciliation job can't confirm the document actually exists in R2 — a broken verification link is a legal/trust issue, not just a cosmetic one.

### 6.5. Commission Split Validation as a Hard Constraint
§5.2 states the 100% commission split rule as guidance for the AI agent, but as written nothing stops a Super Admin from saving a misconfigured row in `CommissionSetting`.
* Enforce the **Company % + City % + SubCity % + Broker % = 100%** rule as a database-level check constraint on `CommissionSetting` or a transaction-level validation at the application layer, not just a convention — an invalid config should be rejected at save time, not discovered later when a deal closes with the wrong payout amounts.
* Log and alert (not just block) on any attempted save that fails this validation, since it likely indicates a UI bug rather than admin error.

### 6.6. Boost Feature Governance
The `ListingBoostRecord` model (§4.2) already covers Boost duration (`duration_days`, default 7, with `expires_at`) — that part of this concern is resolved at the schema level. What's still missing is capacity and fairness within a subcity:
* Define a **cap on concurrently boosted listings per subcity** so the "Featured Listings" section can't be entirely dominated by one high-spending broker, which would undermine trust in the feature for smaller brokers and owners. This would need to be enforced at the application layer (e.g. reject a new Boost request if the subcity's active-boost count is at cap) since nothing in the schema currently limits it.
* Specify **tie-breaking order** for boosted listings (e.g. boost purchase time, listing recency, or rotation) so the Featured section doesn't always show the same fixed order to every tenant — there's no `priority_rank` or similar field on `ListingBoostRecord` to support this yet.

### 6.7. Anti-Leak Enforcement Beyond the T&C Warning
The Anti-Leak protocol (§2.6) relies on a legal warning checkbox plus the `Dispute` model (§2.7.2) as its enforcement mechanisms — once contact links are unlocked, the platform still has limited technical visibility into whether the deal closes on-platform or moves to a private WhatsApp/Telegram thread.
* `LocalBrokerProfile.performance_rating` and `compliance_flag` (§4.1) already give the schema a place to track per-broker trust — but nothing currently *computes* this from lead-to-close conversion. Application logic should periodically calculate each broker's ratio of `Lead`/`ShowingRequest` volume to actual `ListingTransaction` closes, and adjust `performance_rating` or set `compliance_flag = true` when that ratio falls suspiciously low.
* This is a detection/incentive mechanism, not a technical block — it should be paired with badge-based incentives (better commission splits via `CommissionSetting`, priority placement) that make staying on-platform more attractive than the warning alone.

### 6.8. Lead Model Field Gaps
The "Contact Agent" form described in §2.6.2 has two fields with no corresponding column on `Lead`:
* **Email Address** — `Lead` has no email field; only `prospect_contact` (phone) exists. If email capture matters for diaspora-style leads (distinct from the diaspora *auth* flow in §2.6.6, which is about logged-in tenants, not anonymous leads), add a nullable `prospect_email String?` to `Lead`.
* **"Allow Direct Call" toggle** — described in §2.6.2 and §2.6.4 as driving a high-priority "Call Now" badge, but `Lead` has no boolean field to store it. Add something like `allow_direct_call Boolean @default(false)` so the SubCity Admin dashboard can actually query and badge these leads, rather than relying on parsing free text out of `message`.
* Neither gap is large, but both are required before the form in §2.6.2 can be implemented exactly as specified — right now the data would have nowhere to go but the `message` text field, which defeats the purpose of having a structured toggle and a separate optional contact channel.

---

## 7. Implementation Classification for AI Coding Agents (Create vs. Update)

> [!IMPORTANT]
> This system is **already built and running**. Every item below is tagged so an agent never has to guess whether a change is additive or whether it's modifying live tables/logic. **CREATE** items are new files/models/columns with no existing rows or call sites to break — implement directly. **UPDATE** items touch something that already exists in production — these need a migration plan, a check for existing data, and a search of the codebase for every call site before changing behavior, not just a schema edit.
>
> Default rule for an agent picking up any task from this document: if a task isn't listed here, treat it as **UPDATE** until proven otherwise — assume something already depends on the current shape unless you've verified there's no existing model/column/endpoint with that name.

### 7.1. CREATE — net-new, no collision risk

| Item | What to do | Why it's safe to just add |
| :--- | :--- | :--- |
| `UserFavorite` model (§4.8, §2.6.8.A) | Add the model exactly as drafted in §4.8. Run a standard additive migration. | Brand new table. No existing code references it, no existing rows to reconcile. |
| `Lead.prospect_email` (§6.8) | Add as `String?` (nullable, no default needed). | Additive column on an existing table — safe because it's nullable; every existing `Lead` row simply gets `NULL`, and no existing INSERT statement breaks since the column isn't required. |
| `Lead.allow_direct_call` (§6.8) | Add as `Boolean @default(false)`. | Additive column with a default — existing rows backfill to `false` automatically, existing INSERT statements that don't mention this column still work. |
| `LeaseContract` auto-creation logic (§2.7.1), if not yet wired up | New service/cron logic that creates a `LeaseContract` when a rental `ListingTransaction` closes. | The model already exists in schema; if the *logic* that populates it was never built, this is new application code, not a schema change. |
| `Dispute` creation/resolution endpoints (§2.7.2), if not yet wired up | New API routes + UI for opening/resolving disputes against a `ShowingRequest`. | Same situation — model exists, application logic may not. Building it is additive. |
| Renewal cron job (§2.7.1, §5.3) | New scheduled task reading `renewal_due_at`. | Reads existing fields, writes only to `LeaseContract.renewal_status`/`renewal_notified_at` — no other system depends on this cron *not* running yet. |
| Boost cap/tie-break logic (§6.6) | New application-layer check (count active boosts per subcity before allowing a new one); new `ORDER BY` clause for Featured Listings query. | Pure application logic, no schema change required at all — implement as a guard clause and a query ordering tweak. |
| Lead-to-close conversion job (§6.7) | New scheduled job computing `performance_rating`/`compliance_flag` from existing `Lead`/`ShowingRequest`/`ListingTransaction` joins. | Reads existing data, writes to fields that already exist on `LocalBrokerProfile` but are currently only updated manually — this is new logic layered on an existing field, not a schema change. |

### 7.2. UPDATE — touches existing behavior, needs care

| Item | What's already live that could break | Migration approach |
| :--- | :--- | :--- |
| `CommissionSetting` sum-to-100 constraint (§6.5) | If any existing `CommissionSetting` row currently sums to ≠100% (check before adding the constraint!), a `CHECK` constraint migration will **fail to apply** or silently reject future writes to that row. | 1) Query all existing rows and verify each sums to 100% first. 2) Fix any that don't. 3) Only then add the constraint. Do this as a read-only audit step before touching schema — don't add the constraint blind. |
| `PayoutRequest` idempotency key (§6.1) | Existing settlement endpoints/server actions that call "mark settled" — adding a required idempotency key changes that function's signature/contract. Any frontend code currently calling it without a key will break. | Add the column as **nullable** first (non-breaking), update the settlement endpoint to accept-but-not-require it, update frontend call sites to start sending it, then — only after confirming all call sites updated — consider making it required. Three-step rollout, not one migration. |
| Boost duration enforcement (§6.6) if `ListingBoostRecord.expires_at` isn't currently being checked anywhere | If listings are currently treated as "boosted forever" once `is_boosted = true` and no code path ever flips it back, adding expiry enforcement will change live listing rankings the moment it ships. | Audit: does a cron job currently read `ListingBoostRecord.expires_at` and flip `Listing.is_boosted` back to `false`? If not, this is a **behavior change**, not a bugfix — brokers with currently-active boosts will suddenly see them expire. Communicate this change before shipping, and consider grandfathering already-boosted listings with a one-time extended expiry. |
| `ShowingRequest` OTP/`verification_code` field (§4.3) | Unclear whether this was ever implemented as a field or whether `client_confirmed`/`owner_confirmed` booleans are the real mechanism in production. | **Don't add a new field speculatively.** First check the actual running codebase/schema for whether `verification_code` exists today. If it does and this doc is just out of date, update the doc instead. If it genuinely doesn't exist and OTP-based showing confirmation is desired, treat this as net-new (§7.1 territory) rather than retrofitting it into the existing `client_confirmed` flow, since changing what "confirmed" means for in-flight `ShowingRequest` rows could misrepresent already-confirmed showings. |
| `anti_leakage_threshold_etb` / `free_tier_price_threshold_etb` naming (earlier reconciliation) | If any deployed code, environment config, or admin UI label still references the old name, renaming the column is a **breaking change** to whatever reads/writes it. | Confirm which name the actual deployed `SystemConfiguration` table uses today. If it's already `anti_leakage_threshold_etb`, this doc reconciliation was purely documentation and nothing to change in code. If production still has the old name, do a proper column-rename migration (add new column → backfill → switch reads → drop old column), not a find-and-replace. |
| Invoice status vocabulary reconciliation (§3) | If any existing dashboard UI, API response, or report currently displays `Pending`/`Unpaid`/`Approved`/`Completed` as literal strings (rather than `PayoutRequest.status` values), changing the displayed vocabulary is a **user-facing change**, not just internal renaming. | Check whether City Admins/Brokers currently see these exact words in the live UI. If so, this is a UX/copy decision (do you want to relabel `settled` as "Completed" for display purposes, or actually change what data drives the screen?) — separate from any schema change, and worth deciding deliberately rather than letting an agent silently change UI copy while touching the backend. |

### 7.3. How to brief an AI coding agent on any single item from this document
For any task pulled from §6 or §7.1/7.2, give the agent three things up front: (1) the relevant section number from this document, (2) explicit confirmation of which bucket it's in — **CREATE** or **UPDATE** — and (3) for UPDATE items specifically, an instruction to search the existing codebase for current call sites/usages of the field or model *before* writing any migration, rather than assuming the doc's description of "current state" is still accurate. This document describes intent; the running codebase is the actual ground truth on what's already wired up.