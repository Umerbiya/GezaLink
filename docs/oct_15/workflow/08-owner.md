# Property Owner (`tenant` with `Profile.is_owner = true`)

## 1. Who they are

A person who lists **their own** property. There is **no owner role**: an owner is an ordinary `tenant` profile with the `is_owner` capability flag (the old `direct_owner` role is gone). An owner can still browse, favorite and make offers as a tenant. As the listing's `owner_id` they are the **property side** of every offer on their listings.

## 2. Access & scope

- **Surfaces:** `marketplace-app` (`owner/index`, `owner/new`, `owner/[id]`, `owner/boost`, `owner/offers`) and the portal public site (`/{locale}/owner`, `/offers`, `/account`).
- **Scope:** their own listings (`owner_id = me`) and offers on them. A signed-in non-owner visiting `/owner` sees an explanation of how to become one.
- **Not admitted** to `/admin/*`.
- **Becoming an owner:** `createOwnerProfile` sets `is_owner = true`; identity document upload (`generateIdentityUploadUrl` → `submitIdentityDocument`) feeds `identity_verification_status`. Staff can also set the flag when creating a tenant (`/admin/users`).
- **Brokers cannot self-list as owners** in marketplace-app (closed by `2026-08-06-restrict-broker-owner-listing.sql`).

## 3. Daily workflow

```text
Become an owner → upload identity document  (private bucket; reviewed by SubCity/City/Super Admin)
   │
Create listing DRAFT (details, map pin, photos, optional video)
   │   Tier-1 (free)  → may submit without identity verification
   │   Tier-2 premium → submit blocked with IDENTITY_NOT_VERIFIED until identity is verified
   ▼
Submit for review → status pending_verification → SubCity Admin of the listing's sub-city is notified
   │   (ownership document upload per listing: verifications/ownership/…, private bucket; duplicate proofs refused)
   ▼
Admin approves → ACTIVE (30-day cycle)   or   rejects → back to DRAFT with a rejection reason
   │
While active: receive offers → accept / counter / reject · renew · request Boost
   │
Offer accepted → showings & paper Agreement handled by staff → deal closed → listing rented / sold
```

## 4. Feature list

| Area | Feature | Notes |
|---|---|---|
| Profile | create owner profile; identity verification; view verification status | `owner-auth.ts`, `owner-verification.ts` (`getVerificationStatus`) |
| Listings | create draft, edit, **submit for review**, soft-delete, list mine, view one | `owner-listings.ts`; only on own listings, only `draft` can be submitted |
| Lifecycle | **renew** (only `active` listings) | `owner-lifecycle.ts`; 30-day expiry window; reminders by the `listing-lifecycle` cron |
| Boost (Featured) | view options (packages, bank accounts), **request boost** by bank transfer, see request status | queue reviewed by scoped admins; per-sub-city cap enforced at approval |
| Media | photo and video upload, media reconcile | public bucket `listings/`, `videos/` |
| Offers | list offers on own listings, thread, **accept / counter / reject**, report fall-through, view customer contact once released | property side — the owner acts themselves. Intake / SubCity / Super Admin act for them only with a recorded consent call; **advisors never do** |
| Price drops | owner price drop appears on `/discounts` while unexpired | revalidated every 60 s |
| Account | profile, notifications, preferences, account deletion request, saved searches, favorites | same as tenant |

## 5. Rules in force

- Owner can edit/renew/delete only their own listings; City/Super Admin can do so for any in scope.
- **Anti-leakage:** listings under the ETB threshold are direct-tier — the owner's phone is shown, no inquiry is created, GezaLink is not party to that contact. Above it, tenant contact is mediated and the **contact-exchange moment** is stamped when the Agreement is `filled`.
- **Reservations:** the first accepted offer soft-reserves (`under_offer`, listing stays visible, rivals queue). The **72-hour hard reserve** starts at the first tenant signature (one extension, by intake/SubCity Admin/Super Admin).
- **Paper Agreement:** the owner and tenant sign the paper themselves; GezaLink staff witness and record it. The owner signature and photo are recorded by the capturer or designated closer.
- Ownership proofs, identity documents and agreement photos live in the **private** bucket and are only readable through expiring presigned URLs.

## 6. What they cannot do

- Approve their own listing; raise a listing to Tier-2 without identity verification.
- See other owners' listings or any customer's private data (advisor notes, activities).
- Act for the tenant on an offer, run showings, capture or close Agreements, verify deals.
- Become staff by being an owner — roles and the flag are independent.

## 7. Hand-offs

- **To SubCity Admin:** listings for approval; identity/ownership proofs; boost requests.
- **From Tenant/Advisor:** offers, showing requests, appointments.
- **To staff:** after acceptance, an advisor or executor handles showings/paper; the designated closer closes; City Finance verifies and pays out.

## 8. Source of truth

`public/owner-auth.ts`, `owner-listings.ts`, `owner-lifecycle.ts`, `owner-verification.ts`, `owner-media.ts`, `public/offers.ts`, `listings.ts`, `verifications.ts`, `boost.ts`; marketplace-app `src/app/owner/*`; portal `(public)/owner/page.tsx`.
