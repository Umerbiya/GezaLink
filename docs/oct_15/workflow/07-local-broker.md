# Local Broker (`local_broker`)

## 1. Who they are

A property-side professional who lists and manages properties on GezaLink and answers offers on them. Uses **partner-app** (a separate Expo app for brokers; the portal does not admit this role). Capability depends on **tier**:

| Tier | Listings | Showings | Agreement & deals |
|---|---|---|---|
| **Standard** (default for every new broker) | create/edit; every submission goes to **Pending Approval** for a SubCity Admin | cannot execute | cannot capture or close |
| **Verified** | create/edit; submission **auto-approves** | cannot execute | cannot capture or close |
| **Premium** | create/edit; **auto-approves** | **executes showings** on own listings; Schedule tab; own calendar | holds agreement codes; **captures** agreements; **closes deals** when they are the designated closer |

Listings carry a matching `listing_source` (`standard_/verified_/premium_broker_sourced`); an admin creating a listing for a broker must pick a broker whose tier matches the source.

Tier is changed only by City Admin or Super Admin (never SubCity Admin) and writes an audit row plus a notification to the broker.

## 2. Access & scope

- **Surface:** partner-app (`partner-app/src/app/**`), talking to `apps/api` through `@Gezalink/api-client`. No portal access; `local_broker` is not in `PORTAL_ROLES`.
- **Scope:** their own listings and offers on them; showings where they are the assigned executor; their own calendar and deals. Primary sub-city is set at onboarding.
- **Gating (NavigationGate):** onboarding → login or apply → forced password change (temporary credentials) → application status (pending / rejected / none) → the tab app for approved brokers.
- **Tier-aware tabs:** Dashboard, Listings, Deals, Offers for everyone; **Schedule** only for Premium (and SubCity Admins using the app).
- **Assignment status:** `blocked` = read-only, excluded from the fallback chain; `revoked` = no entry.

## 3. Daily workflow

```text
Apply (phone OTP, professional details, ID + business license + photo)
   → Application status: pending → approved by SubCity/City/Super Admin (standard tier) or rejected with reason
   → first sign-in: forced password change

Listings: create (map picker, media, video) → submit
          standard → Pending Approval (SubCity Admin) · verified/premium → live immediately
          renew (30-day cycle), close, reopen, delete, request Boost (bank transfer, approved by admin)

Offers on my listings (property side): read thread → accept / counter / reject  ·  report fall-through
          contact details of the customer are released through the offer contact view

Premium only:
   Showings assigned to me → Schedule → showing/[id]: start (soft geofence) → customer OTP → complete / no-show → outcome
   Accepted offer → Agreement: draft → tenant signature (witnessed) → owner signature → photo + bound code serial
   Designated closer → Close deal: closing price, payment channel & reference, seller details, commission preview
```

## 4. Feature list (partner-app screens)

| Area | Screen | What the broker does |
|---|---|---|
| Onboarding / auth | `onboarding`, `(auth)/login`, `(auth)/forgot-password`, `change-password` | phone + password; reset by phone OTP; forced change on first login |
| Apply | `apply/{index,professional,documents,success}`, `application-status` | submit an application; see status/rejection reason |
| Dashboard | `(tabs)/index` | counts of active / pending listings, offers, commissions (`getBrokerDashboard`) |
| Listings | `(tabs)/listings`, `listing/new`, `listing/[id]`, `listing/boost` | CRUD with status filter; renew; set status; request boost (packages and bank accounts from `get_boost_options`) |
| Offers | `(tabs)/offers`, `offer/[id]` | paginated offers on own listings; thread; `respondToOffer`; `reportFallThrough`; `fetchOfferContact` |
| Deals | `(tabs)/deals`, `deal/[id]` | list by bucket, detail, commission statements (`getBrokerCommissions`, `getBrokerTransactionDetail`) |
| Close deal | `close-deal/[offerId]` | **designated closer only**: closing price, contract type (rental/sale), payment account, commission preview |
| Agreement | `agreement/[offerId]` | capture flow with **offline-safe local drafts** synced by `client_draft_id`; tenant/owner signature timestamps; photo upload (WebP) + code serial |
| Schedule | `(tabs)/schedule`, `schedule/[date]` | Premium: block/unblock slots (`personal_time`, `company_activity`), reschedule showings |
| Showing execution | `showing/[id]` | start, verify customer OTP, complete with outcome + note |
| Account | `(tabs)/account`, `profile`, `edit-profile`, `notification-preferences`, `notifications` | profile, theme, language (en/am), push preferences, privacy/terms |
| Forced update | `update-required` | blocks builds below the server's minimum version |

## 5. Rules in force

- **Property side:** a broker is the `listing responder` (`coalesce(local_broker_id, owner_id)`) for their listings and answers offers themselves. An intake agent or SubCity/Super Admin may act for them only with a recorded consent call. **The customer's advisor never can.**
- **Executor:** assigned only; the listing's Premium Broker is the default delegate.
- **Capturer vs closer:** a Premium Broker who is both takes the simple path. When they close, the **tenant confirms the closing amount** (`confirm_closing_amount`); an unresolved confirmation or a closing price >10% below the accepted offer holds the deal for a City Admin variance approval before finance can verify.
- **Anti-leakage:** below the configured ETB threshold a listing is "direct-tier": the owner's contact is shown, no inquiry is created and the brokerage workflow does not apply. Above it, contact is mediated.
- **Commission:** the broker is a payee on verified deals; split frozen from the commission rule at close time.
- **Integrity metrics** (variance, tenant-mismatch, dispute rates) are visible to City Admin/Super/Finance; nothing auto-revokes tier.

## 6. What they cannot do

- Standard/Verified: execute showings, hold codes, capture agreements, close deals.
- Any tier: change their own tier, approve their own listings (standard), see other brokers' listings, access the portal, act for the customer, verify deals or settle payouts.
- Owner self-listing in marketplace-app is closed to brokers (`2026-08-06-restrict-broker-owner-listing.sql`); brokers list only in partner-app.

## 7. Hand-offs

- **To SubCity Admin:** standard-tier listings (approval), boost requests.
- **From Advisor/Intake:** delegated showings (Premium).
- **To City Finance:** a closed deal enters verification; payouts follow.
- **From Tenant:** inquiries, offers, appointments on their listings.

## 8. Source of truth

`partner-app/src/app/**`, `partner-app/src/services/*`, `packages/api/src/public/broker.ts`, `public/broker-finance.ts`, `brokers.ts`, `broker-applications.ts`, `permissions.ts` (`property_side`, `executor`, `premium_broker*` rules), `apps/api/src/rpc/http-map.ts`. (`partner-app/README.md` is partly stale — it still mentions Supabase and `close-deal/[leadId]`.)
