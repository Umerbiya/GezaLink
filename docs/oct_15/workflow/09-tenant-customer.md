# Tenant / Customer (`tenant`, and signed-out guests)

## 1. Who they are

The person looking for a property to rent or buy. In the workflow they are the **Customer**: one real person, which may be a guest (known by phone first) and may later be linked to a profile. A tenant who also holds `is_owner` is an [Owner](08-owner.md) as well; the two capabilities are independent.

## 2. Access & scope

- **Surfaces:** `marketplace-app` (tabs: Explore, Search, Saved, Account) and the portal public site `/{locale}/(public)/*` (listings, map, favorites, saved searches, offers, appointments, account). Locales `en` and `am`.
- **Not admitted** to `/admin/*`; `/account/*` checks cookie presence only, with role gating at page/action level.
- **Guests (no account)** can browse, search, view the map, open listing detail, and tap **Contact** (creates an inquiry). Favorites and saved searches are kept in a **guest local store by design** and merged on sign-in (`syncGuestFavorites`, `syncGuestSavedSearches`) — this is intentional, not a parity gap.
- **Signed-in tenants** additionally get offers, appointments, requests, notifications and profile. Sign-in methods: password, Google, phone/email OTP (`signInWithPassword`, `requestOtpAction`/`verifyOtpAction`, `startPhoneRegistration`/`startEmailRegistration`, `completeRegistration`, reset flow).
- **History links only through a verified contact.** A guest's earlier inquiries and requirements attach to a profile only when the contact equals the profile's *verified* phone or email (`_link_customer_profile`). A typed or partially matched number never links.

## 3. Daily workflow

```text
Browse / search / map / discounts ──► favorite · save a search (alerts by cron)
   │
   ├─ CONTACT a listing ──► inquiry (+ customer + requirement find-or-create)
   │     above the ETB threshold: mediated; below it (direct-tier): owner's phone shown, no inquiry
   ├─ FIND ME (describe what you want) ──► inquiry + requirement
   └─ SEND OFFER ──► inquiry + requirement + offer
          │
          ▼  Intake qualifies (name, purpose, criteria) → advisor assigned automatically
          │
My Requests ── see the requirement, its status and advisor; cancel (reason: customer_cancelled)
Appointments ── a staff-booked showing: confirm or cancel (until it starts); the executor starts it and you read them the OTP
Offers ── draft prepared by your advisor → confirm or decline in-app
          submit · counter · accept · reject · withdraw · thread · owner contact (after release) · report fall-through
Agreement ── you and the owner sign the paper yourselves; staff witness it; the 72 h reserve starts at your signature
Closing amount ── when a Premium Broker closes, you are asked to confirm the amount
```

## 4. Feature list

### Discover
| Feature | Where | Notes |
|---|---|---|
| Explore (home), search with filters, map, listing detail | marketplace `(tabs)/index`, `(tabs)/search`, `map`, `listing/[id]`; portal `/listings`, `/map`, `/listings/[id]` | public, no auth lookup in middleware |
| Discounts (active owner price drops) | `discounts`, portal `/discounts` | live while unexpired |
| "N people negotiating" signal | listing detail | aggregate only, no PII |
| Favorites | `(tabs)/favorites`, `/favorites` | guest-local → server on sign-in |
| Saved searches (+ alerts) | `saved-searches` | `notify-saved-searches` runs hourly |
| Recently viewed | listing views | |

### Contact and requirements
| Feature | Notes |
|---|---|
| Contact property (`recordContactInquiry`, `getContactChannels`) | guest allowed; rate limited by contact value, device id and IP; consent timestamp stored |
| **Find Me** (`submitFindMe`) | entry point that opens a requirement |
| **My requests** (`getMyRequirements`, `/account/requests`) | list and detail of own requirements |
| Cancel my requirement (`cancelMyRequirement`) | matrix: customer may cancel own, reason `customer_cancelled` |
| Shortlist | mark interest / reject on own requirement |

### Showings
| Feature | Notes |
|---|---|
| Appointments (`getTenantShowings`, `appointments`, `appointments/[id]`) | showings are **booked by staff**; customer self-booking was removed (D2) |
| Confirm / cancel showing | cancel own, only before `in_progress` |
| Showing OTP | the customer needs a GezaLink account for the OTP to reach them; the executor enters it to start |
| Reschedule | by the executor or staff, not the customer |

### Offers (customer side)
| Feature | Notes |
|---|---|
| Submit offer (`submitOffer`) | one offer per customer + requirement + listing; errors: `offer_exists`, `offer_too_low`, `customer_blocked` |
| Confirm / decline an advisor's draft | `confirmOfferDraft`, `declineOfferDraft` |
| Respond (counter / accept / reject), withdraw | turn-based (`submitted` = property side's turn, `countered` = customer's); counters capped at 10 rounds (`counter_limit_reached`); `not_your_turn`, `offer_closed` |
| Thread, owner contact, active offer counts | contact released after acceptance |
| Report fall-through | accepted deal collapses; listing reopens |
| Advisor acting for you | only with your recorded verbal consent (`on_behalf_actions`) |

### Account
| Feature | Notes |
|---|---|
| Profile (`getTenantProfile`, `updateTenantProfile`) | own profile only; the 360 read model redacts staff-only fields |
| Notifications and preferences | in-app, push, SMS |
| Language (en/am), theme, legal pages, about | |
| **Delete account** (`requestAccountDeletion`) | |
| Onboarding, forced app update | `onboarding`, `update-required` |

## 5. Rules in force

- **One customer per person**: contacts are unique by normalized `(kind, value)`; phone values are `+251` E.164. A household sharing a handset is one customer; requirements keep their needs separate.
- **Blocked / merged customers** cannot self-serve new requirements, inquiries or offers; merged ones are read-only.
- **A showing outcome or an offer rejection never closes your requirement.** Only a verified deal (`fulfilled`), your own cancel, a merge, or expiry does. Expiry: active/paused with no activity for 60 days, or new/qualifying for 14 days (default values from system configuration).
- **Returning customers get a new requirement**; terminal ones are never reopened.
- **Phone-only customers** cannot yet have offers opened for them by staff (`customer_not_registered`) — they must sign up.
- Staff-only notes, activities and advisor data are never shown to the customer.

## 6. What they cannot do

- Book their own showing, start a showing, see staff notes, read other customers' data.
- Act on the property side, capture or close an Agreement, or reach any admin page.
- Reopen a closed requirement or offer.

## 7. Hand-offs

- **To Intake:** every inquiry. **To Advisor:** the activated requirement.
- **To Owner/Broker:** offers and showing requests on their listing.
- **To Executor:** the OTP at the door.
- **To the designated closer / City Finance:** nothing directly; the customer confirms the closing amount when asked.

## 8. Source of truth

`packages/api/src/public/{auth,inquiries,requirements,showings,offers,tenant-account,favorites,saved-searches,search,listing-detail}.ts`, `permissions.ts` (`customer` column), marketplace-app `src/app/**`, portal `(public)/**`.
