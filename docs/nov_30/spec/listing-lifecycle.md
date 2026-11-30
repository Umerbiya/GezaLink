# Spec: listing lifecycle, moderation and verification

Covers D8, D12, D14, D15, R4, R5.

## 1. Listing status

```prisma
enum ListingStatus {
  draft
  pending_payment   // submitted; no listing_slot entitlement yet (open order)
  pending_review    // slot attached; auto-checks done; in moderator queue
  active
  paused            // lister hid it; the slot clock keeps running
  under_offer       // an offer was accepted; still visible, badge shown
  rented            // terminal
  sold              // terminal
  expired           // slot ended; renewable
  rejected          // moderator rejected; editable → resubmit
  removed           // moderator take-down; terminal
  archived          // lister deleted; terminal
}
```

### Transition table (seeded into `workflow_transitions`, guard in `enforce`)

| From | To | Actor | Door | Side effects |
|---|---|---|---|---|
| draft | pending_payment | lister | `submitListing` | requires phone verified + content validation; no usable slot entitlement and `billing.enforce` → order created |
| draft | pending_review | lister | `submitListing` | usable slot consumed (or `billing.enforce = false`); auto-checks run |
| pending_payment | pending_review | system | `onOrderConfirmed` | slot attached |
| pending_payment | draft | lister | `cancelSubmission` | open order cancelled |
| pending_review | active | moderator / system | `approveListing` / auto-publish | `published_at`, `ranked_at`, `expires_at = now + slot.duration` |
| pending_review | rejected | moderator | `rejectListing(reason_code, note)` | slot returned as a credit entitlement (Q3) |
| rejected | pending_review | lister | `resubmitListing` | re-runs checks; uses the returned credit |
| active | paused / paused → active | lister | `pauseListing` / `resumeListing` | removed from / restored to search |
| active | under_offer | system | `acceptOffer` | other open offers → declined |
| under_offer | active | lister | `reopenListing` | accepted offer → `rescinded` |
| active, under_offer | rented / sold | lister | `markClosed(outcome)` | open offers declined; chats remain readable, closed for new offers |
| active, paused, under_offer | expired | cron | `listing-expiry` | reminder notifications at T-7d, T-1d |
| expired | pending_payment / pending_review | lister | `renewListing` | same as submit, but no re-review if content is unchanged (straight to active) |
| any non-terminal | removed | moderator | `removeListing(reason)` | slot not refunded; lister notified |
| any non-terminal | archived | lister | `archiveListing` | |

**Edits to a live listing.** Minor fields (description wording, amenities, availability date) apply immediately. *Material* fields go back to `pending_review` while the old version stays visible: price changes of more than 30%, purpose, type, location, or more than 50% of the photos replaced. This is implemented as a `listing_revisions` row that holds the pending changes, so the live listing is never hidden while it waits for review.

**Price history (R4).** Every price change inserts `listing_price_history(old, new, changed_at)`. The `price_reduced` badge shows for 14 days after a decrease of at least 5%. It replaces `listing_promotions`, the `deal_price` / `deal_expires_at` outputs and the `/discounts` page.

## 2. Automated checks (`listing_moderation_checks`)

These run on submit, resubmit and material edit. Each check writes a `pass | warn | fail` row with details.

| Check | Rule | Result |
|---|---|---|
| Required fields | title, price, type, purpose, sub-city, ≥ 3 photos, description ≥ 80 chars | fail → submit blocked client-side and server-side |
| Banned words / contact in text | phone numbers, URLs, "commission", scam phrases (en and am lists in `system_configuration`) | warn (strip suggestion), fail for blocklist words |
| Duplicate photos | perceptual hash (pHash) of each photo vs other *non-terminal* listings of **other** owners | warn ≥ 1 match, fail ≥ 3 |
| Duplicate listing | same owner, same sub-city + type + price within 2% + title similarity > 0.8 | warn |
| Price sanity | price outside [p5/3, p95×3] for (city, purpose, type) | warn |
| Image quality | min resolution 800×600, not blank | warn |

**Auto-publish (D14).** A listing skips the manual queue when **all** of the following hold:
1. no check `fail` and at most one `warn`;
2. the owner has an active subscription **or** a trust badge (Verified Owner / Verified Agency);
3. the owner has no listing `removed` in the last 90 days.

Auto-published listings are sampled into a **spot-check** queue at `system_configuration.spot_check_rate` (default 20%).

**Rejection reasons** are codes with bilingual copy: `incomplete_info`, `poor_photos`, `duplicate`, `misleading_price`, `prohibited_content`, `wrong_category`, `suspected_fraud`, `other` (note required).

## 3. Verification (D15, D17)

```prisma
enum VerificationKind   { phone identity business_license }
enum VerificationStatus { submitted approved rejected revoked }
```

| Kind | Who | Evidence | Reviewer | Expiry |
|---|---|---|---|---|
| phone | any user | OTP (existing SMS provider) | system (auto-approved) | none; a new number means re-verify |
| identity | individual accounts | document type (Q5), number, front/back photo, selfie (optional) → private bucket `verifications/` | moderator | document expiry date if given |
| business_license | agency accounts | trade license number, licence photo, TIN (optional), registered business name (must match the agency name) | moderator | licence renewal date (required); reminder at T-30d |

- Only one `submitted` verification of each kind at a time. A rejection carries a reason code and note, and the user can resubmit.
- Revocation (moderator, with a reason) immediately removes the derived badge, because badges are computed. Listings stay live but lose the trust badge, and auto-publish eligibility is recalculated.
- Verification documents are presigned only to the owner and to moderators. They are deleted 90 days after a rejection or revocation. Approved evidence is kept while the account exists.

## 4. Lister and agency profile

- **Individual:** display name, avatar, member since, badges, active listings. The phone number is never on the public profile. It is revealed per listing (D13).
- **Agency (`agency_profiles`):** `business_name`, `slug` (public page `/agencies/<slug>`), logo, cover image, about (en/am), office address + sub-city, office phone, website, languages spoken, `license_number` (shown only once Verified Agency is approved).
- Each listing can carry an optional `agent_display_name` (R11).

## 5. Location (R5)

`cities` and `sub_cities` stay as reference data managed in `/admin/locations`. Every column, table and function about sub-city *routing* is dropped: `subcity_phone_number`, WhatsApp/Telegram routing, `sourcing_admin_id`, advisor and admin profiles. Listings keep `sub_city_id`, `lat` and `lng`, `show_map`, and the geo-obfuscation of displayed coordinates (`geo-obfuscation.ts`). A free-text `neighborhood` is added.

## 6. Ranking hooks

Each listing carries `ranked_at` (set at publish, renew and Refresh) and `published_at` (never changed by Refresh). The default sort "Recommended" and the boost placement are specified in `monetization.md` §4.
