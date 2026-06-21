# Property Marketplace - AI Coding Agent Reference Document

## 1. Project Overview & Hierarchical Scope

This platform is a property marketplace for the sales and rental of various real estate assets (**House, Apartment, Condo, Commercial, and Land**). The business is launching initially in **Addis Ababa, Ethiopia**, with a scalable architecture designed for future expansion into other Ethiopian cities.

> [!NOTE]
> All financial transactions are currently processed manually via bank transfers. However, the database and state machine are architected to support automated online payments (via Telebirr, CBE Birr, Chapa, etc.) in the future.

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

| Business Role | DB `UserRole` / Profile | Scope & Representation |
| :--- | :--- | :--- |
| **Super Admin** | `admin` | Global system control and company configuration. |
| **City Admin** | `admin` | Scoped to a specific city. Manages subcities and processes manual financial clearances. |
| **SubCity Admin** | `salesperson` | Scoped to a specific subcity (e.g. Bole). Manages local listings, brokers, and leads. |
| **Broker** | `local_broker` | Local delalas/brokers bound to a specific subcity. |
| **Direct Owner** | `client` | Property owners listing assets directly without brokers. |
| **Tenant / Prospect** | `client` | App users searching, requesting showings, and submitting applications. |

---

## 2. Actor Roles & Detailed Use Cases

### 2.1. Super Admin (System Owner / Company)
The highest authority in the system. Responsible for global configuration, macro-management, and platform health.
* **Hierarchy Management**: CRUD operations for Cities and SubCities. Create and manage City Admin and SubCity Admin (`salesperson`) accounts.
* **Global Settings**:
  * Set the **Minimum Threshold Amount** (`free_tier_price_threshold_etb` in `SystemConfiguration`) for platform commission routing.
  * **Dynamic Commission Percentile Split**: Configure the commission percentages across the tiers (Company, City Admin, SubCity Admin, and Broker) based on the listing source:
    * **Scenario A (Direct Owner)**: Specific split when a listing is closed directly without a broker.
    * **Scenario B (Premium Broker)**: Favorable commission rate split to incentivize premium brokers.
    * **Scenario C (Verified/Standard Broker)**: Standard baseline commission rate split.
* **System Oversight**: Monitor global system traffic, run spam detection protocols, and manage system-wide reports/complaints submitted by tenants.

### 2.2. City Admin (Regional Finance & Management)
Responsible for complete operational and financial oversight of everything beneath their assigned City.
* **Complete Management Control**: Full CRUD capabilities for all SubCity Admins, Brokers, Listings, and Direct Owners within their designated city.
* **Lead Oversight**: View and manage all tenant applications submitted within their city.
* **Financial & Invoice Verification**: Act as the primary financial clearinghouse. Receives manual commission payments via bank transfer from tenants/owners into a City-level bank account, verifies transfers, and manually processes payouts down the chain.

### 2.3. SubCity Admin / Salesperson (On-the-Ground Operations)
Localized manager focusing on driving deals, approving content, and maintaining local contact channels.
* **Local Management**: Register and manage brokers operating within their subcity. CRUD and approve/reject standard listings belonging to their subcity.
* **SubCity Routing Configuration**: Configure a SubCity Phone Number. This dynamically routes tenant WhatsApp and Telegram click-to-chat links directly to this subcity's local administrative staff.
* **Lead Intake**: View incoming tenant application forms for local listings.
* **Deal Closure Initiation**: Submit the "Deal Closed" form to signal a successful transaction and kick off the manual invoicing pipeline.

### 2.4. Brokers (`local_broker`)
Real estate professionals bound to a specific SubCity.
* **Badges & Privileges**:
  * *Verified*: Listings are automatically approved (no SubCity Admin manual check required).
  * *Premium*: Listings are automatically approved and they receive a better commission rate (configured by Super Admin).
* **Listing Management**: Create, update, and manage their listings.
* **Listing Lifecycle (30/60 Rule)**: Brokers must renew their active listings every 30 days. If a listing is not renewed after 30 days, the algorithm demotes it to the bottom of the search results. If unrenewed for 60 days, the system automatically deletes the listing.
* **Boost Feature**: Brokers can "Boost" a listing to place it in a prominent "Featured Listings" section for higher visibility.
* **Financials**: View invoice history and tracking status for their commissions.

### 2.5. Direct Owner (`client`)
Property owners managing their assets without a broker.
* **Listing Management**: Create, update, and manage their independent property listings within their respective subcity.
* **Listing Lifecycle (30/60 Rule)**: Owners must renew active listings every 30 days (demoted if unrenewed) and face auto-deletion at 60 days of inactivity.
* **Ownership Verification**: Create on creation the owner should attach ownership verification document.
* **Boost Feature**: Owners can utilize the "Boost" feature to place their property in "Featured Listings".

### 2.6. Tenant (Dynamic Routing & Lead Leakage Prevention Logic)
* **Browsing**: View approved, active, and boosted listings.
* **Contact / Lead Workflow (Critical Security Rule - Anti-Leak Protocol)**:

```mermaid
flowchart TD
    Start([Tenant views Listing]) --> CheckPrice{Listing Price < Minimum Threshold Amount?}
    CheckPrice -->|Yes| ShowDirect[Show WhatsApp/Telegram links of Owner/Broker]
    CheckPrice -->|No| HideDirect[Direct Contact Links Hidden/Locked]

    HideDirect --> FillApp[Tenant fills out Short Application Form]
    FillApp --> AcceptTC[Mandatory T&C check explaining legal repercussions of bypass]
    AcceptTC --> Submit[Submit Application]
    Submit --> RouteAdmin[Dispatch to SubCity & City Admin dashboards for SLA callback]
    Submit --> UnlockLinks[Unlock SubCity WhatsApp/Telegram redirect links for Tenant]
```

---

## 3. Commission & Invoice Lifecycle (State Machine)

The invoice lifecycle involves rigorous state transitions across three roles (Broker, SubCity Admin, City Admin) when a deal is completed.

### Phase 1: Deal Submission
1. SubCity Admin completes a transaction and submits the **Deal Closed Form**.
2. The system generates invoices. The initial status for all parties is set to `Pending`:
   * Broker Invoice Status = `Pending`
   * SubCity Admin Invoice Status = `Pending`
   * City Admin Invoice Status = `Pending`

### Phase 2: Payment Verification
1. The Tenant/Owner manually transfers the total commission money to the City Admin's designated bank account.
2. City Admin manually verifies the incoming bank wire.
3. City Admin clicks **Approve Deal** in the system.
4. The system automatically updates the invoice statuses:
   * Broker Invoice Status $\rightarrow$ `Unpaid` (Platform acknowledges it owes the broker money)
   * SubCity Admin Invoice Status $\rightarrow$ `Unpaid` (Platform acknowledges it owes the SubCity Admin money)
   * City Admin Invoice Status $\rightarrow$ `Approved`

### Phase 3: Payout Execution
1. City Admin manually transfers the commission share to the Broker via bank transfer.
2. City Admin marks the broker payment as completed $\rightarrow$ Broker Invoice Status updates to `Completed`.
3. City Admin manually transfers the commission share to the SubCity Admin via bank transfer.
4. City Admin marks the subcity payment as completed $\rightarrow$ SubCity Admin Invoice Status updates to `Completed`.

### Invoice State Transitions

| Invoice State | Trigger Action | Broker Status | SubCity Admin Status | City Admin Status |
| :--- | :--- | :--- | :--- | :--- |
| **Initial Creation** | SubCity Admin submits Deal Closed Form | `Pending` | `Pending` | `Pending` |
| **City Verification** | City Admin confirms bank receipt & clicks Approve | `Unpaid` | `Unpaid` | `Approved` |
| **Broker Payout** | City Admin manually pays Broker & marks paid | `Completed` | `Unpaid` | `Approved` |
| **SubCity Payout** | City Admin manually pays SubCity Admin & marks paid | `Completed` | `Completed` | `Approved` |

---

## 4. Key Database Model Mapping

* **`Profile`**: Main account containing user role (`UserRole`) and identity verification status.
* **`SalespersonProfile`**: Maps to **SubCity Admin / On-the-Ground Agents** with `assigned_sub_city` (`SubCityEthiopia`).
* **`LocalBrokerProfile`**: Maps to **Brokers** with `primary_sub_city` and a relation to the managing salesperson.
* **`Listing`**: Core marketplace items with `sub_city` (`SubCityEthiopia`), `status` (`ListingStatus`), and `listing_source` (`ListingSource`).
* **`ShowingRequest`**: Legal anchor for client showing schedules, with OTP codes (`verification_code`) and bypass warning system.
* **`ListingTransaction`**: Records closed deals, closing price, and executor.
* **`TransactionLedgerEntry`**: Immutable append-only ledger entries recording commission credits, debits, adjustments, and payouts.
* **`SystemConfiguration`**: Singleton settings row containing global thresholds like `free_tier_price_threshold_etb`.

---

## 5. Key Implementation Notes for AI Agent

### 5.1. Data Isolation & Query Scoping
* **SubCity Admins (`salesperson`)**: All queries must strictly filter by `sub_city` (or `subcity_id`). They must never have read or write access to data where `sub_city` does not match their session profile.
* **City Admins (`admin`)**: All queries must filter by `city_id` (or City context) allowing them access across all underlying subcities belonging to that city.

### 5.2. Dynamic Commission Logic
The Commission calculations must branch depending on the listing source (`Direct Owner`, `Premium Broker`, `Verified/Standard Broker` / Sourcing Type). Regardless of the dynamic variables, the system must validate:
$$\text{Company \%} + \text{City Admin \%} + \text{SubCity Admin \%} + \text{Broker (if applicable) \%} = 100\%$$

### 5.3. Listing Cron Jobs
Implement scheduled tasks (CRON) to evaluate `last_renewed_at` or `expires_at` timestamps:
* **WHERE** `last_renewed_at < NOW() - INTERVAL '30 days'` $\rightarrow$ Flag listing as demoted.
* **WHERE** `last_renewed_at < NOW() - INTERVAL '60 days'` $\rightarrow$ Execute soft-delete or database purge.

### 5.4. Next.js 15 Monorepo Environment Guidelines
> [!IMPORTANT]
> This codebase runs Next.js 15 App Router inside a Turborepo. There are breaking changes, deprecated Next.js APIs, and strict file convention requirements. Refer to `AGENTS.md` and read `node_modules/next/dist/docs/` before implementing any page routing or React server components.