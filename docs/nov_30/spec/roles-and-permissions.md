# Spec: roles, account types and permissions

Covers D4, D5, D15, D17, R3, R8.

## 1. Roles

```prisma
enum UserRole {
  admin
  moderator
  finance
  user
}

enum AccountType {
  individual
  agency
}
```

- `role` decides **staff powers**. Every non-staff person has the role `user`.
- `account_type` decides **lister presentation and limits**. It stays `null` until the user creates their first listing or chooses "I'm an agency". It can change from individual to agency (an upgrade). It can change from agency to individual only while the account has no active listings and no agency subscription.
- Staff accounts (`admin`, `moderator`, `finance`) cannot list or chat. They act on users' content only through the admin console, and every such action is audit-logged.
- `profiles.status`: `active | suspended | deleted`. This replaces `assignment_status` and `staff_assignments` (R8). A suspended user can sign in and read their own data, but every write returns `account_suspended`. The revocation deny-list (Upstash) is kept and keyed on `suspended`.

### Authentication rules carried over

- `admin` and `finance` can get a session only through the emailed-code second factor (today's `two-factor-policy.ts`, re-keyed to the new roles). `moderator` also requires 2FA.
- Staff login lockout (`login-lockout.ts`) stays as it is.
- `/admin/*` middleware: `ROUTE_RULES` rewritten for the 3 staff roles (§4).

## 2. Lister prerequisites

| Action | Requires |
|---|---|
| Create a draft listing | signed in, role `user`, status `active` |
| Submit a listing | everything above, plus **phone verified** (`verifications.kind = phone, status = approved`) |
| Chat, offer, request a viewing, reveal a phone number | signed in, role `user`, status `active`, phone verified (R3) |
| Buy anything | signed in, role `user`, status `active` |

## 3. Permission matrix (v2)

The legend matches `docs/architecture/permission-matrix.md`: ✓ = allowed, **own** = only on rows the actor owns or takes part in, ✗ = denied. "Seeker" and "Lister" are relationships to a listing or thread, not roles.

| Action key | user (seeker) | user (lister, own) | moderator | finance | admin |
|---|---|---|---|---|---|
| `listing.create` / `listing.update` / `listing.submit` | ✓ (becomes lister) | own | ✗ | ✗ | ✗ |
| `listing.pause` / `listing.resume` / `listing.archive` | ✗ | own | ✗ | ✗ | ✗ |
| `listing.mark_rented_sold` / `listing.reopen` | ✗ | own | ✗ | ✗ | ✗ |
| `listing.renew` | ✗ | own | ✗ | ✗ | ✗ |
| `listing.approve` / `listing.reject` | ✗ | ✗ | ✓ | ✗ | ✓ |
| `listing.remove` (take-down) | ✗ | ✗ | ✓ | ✗ | ✓ |
| `listing.report` | ✓ | ✗ (own) | ✗ | ✗ | ✗ |
| `report.resolve` | ✗ | ✗ | ✓ | ✗ | ✓ |
| `verification.submit` | ✓ (own) | ✓ (own) | ✗ | ✗ | ✗ |
| `verification.review` / `verification.revoke` | ✗ | ✗ | ✓ | ✗ | ✓ |
| `conversation.start` / `message.send` | ✓ | own thread | ✗ | ✗ | ✗ |
| `conversation.read_reported` | ✗ | ✗ | ✓ (only threads with an open report) | ✗ | ✓ |
| `user.block` | ✓ | ✓ | ✗ | ✗ | ✗ |
| `notification.preferences` (S5.5) | own | own | own | own | own |
| `offer.submit` / `offer.withdraw` / `offer.counter` (seeker side) | ✓ | ✗ (own listing) | ✗ | ✗ | ✗ |
| `offer.accept` / `offer.decline` / `offer.counter` (lister side) | ✗ | own | ✗ | ✗ | ✗ |
| `viewing.request` / `viewing.cancel` (seeker) | ✓ | ✗ (own listing) | ✗ | ✗ | ✗ |
| `viewing.confirm` / `viewing.decline` / `viewing.reschedule` | ✗ | own | ✗ | ✗ | ✗ |
| `contact.reveal_phone` | ✓ | ✗ (own) | ✗ | ✗ | ✗ |
| `order.create` / `order.cancel` / `payment.submit_receipt` | ✓ (own) | ✓ (own) | ✗ | ✗ | ✗ |
| `payment.confirm` / `payment.reject` | ✗ | ✗ | ✗ | ✓ | ✓ |
| `payment.refund` / `entitlement.grant` | ✗ | ✗ | ✗ | ✓ | ✓ |
| `invoice.read` | own | own | ✗ | ✓ | ✓ |
| `catalog.manage` / `plan.manage` / `bank_account.manage` | ✗ | ✗ | ✗ | ✗ | ✓ |
| `user.suspend` / `user.reinstate` | ✗ | ✗ | ✓ | ✗ | ✓ |
| `staff.manage` (grant or revoke staff roles) | ✗ | ✗ | ✗ | ✗ | ✓ |
| `location.manage` / `settings.manage` / `feature_flag.manage` | ✗ | ✗ | ✗ | ✗ | ✓ |
| `audit.read` | ✗ | ✗ | own actions | own actions | ✓ |
| `report.revenue` | ✗ | ✗ | ✗ | ✓ | ✓ |
| `analytics.listing` (views, leads) | ✗ | own | ✗ | ✗ | ✓ |

Rules:
- Every key has at least one allow test and one deny test (the v1 convention, enforced by `permissions-doc-parity.test.ts`, which is re-pointed at this table).
- **Separation of duties:** a staff member can never act on content they own. Staff cannot list. Finance cannot confirm an order whose `user_id` is their own profile, and the database rejects it as well.
- A badge is never a permission input. It is only displayed.

## 4. Admin route rules

| Route | admin | moderator | finance |
|---|---|---|---|
| `/admin` (dashboard) | ✓ | ✓ | ✓ |
| `/admin/moderation/listings`, `/admin/moderation/reports` | ✓ | ✓ | ✗ |
| `/admin/verifications` | ✓ | ✓ | ✗ |
| `/admin/users` | ✓ | ✓ (suspend only) | read |
| `/admin/payments`, `/admin/orders`, `/admin/invoices`, `/admin/revenue` | ✓ | ✗ | ✓ |
| `/admin/catalog`, `/admin/plans`, `/admin/bank-accounts` | ✓ | ✗ | read |
| `/admin/staff`, `/admin/locations`, `/admin/settings`, `/admin/flags` | ✓ | ✗ | ✗ |
| `/admin/audit` | ✓ | ✗ | ✗ |

## 5. Badges (D17), implementation contract

```ts
// packages/api/src/modules/identity/badges.ts: the ONLY place badges are computed
type TrustBadge  = 'phone_verified' | 'verified_owner' | 'verified_agency';
type StatusBadge = 'pro_member' | 'agency_member' | 'responds_quickly' | 'member_since';
type ListingBadge = 'premium' | 'featured' | 'under_offer' | 'price_reduced';

getProfileBadges(profileId): { trust: TrustBadge[]; status: StatusBadge[]; memberSince: number }
getListingBadges(listing):   { trust: TrustBadge[]; listing: ListingBadge[] }  // trust excludes phone_verified
```

- The SQL view `profile_badges` and the `mobile_listings` columns derive trust badges from `verifications` (approved, not revoked, not expired) and status badges from `subscriptions` / `listing_boosts`. **There is no `is_verified` column anywhere.** A test fails if one is added to `profiles`, `agency_profiles` or `listings`.
- UI: trust badges use the shield/check icon and the colour `trust`. Status badges use a neutral pill and never use the icon or the word "verified" (a lint check on the `en` and `am` message keys under `badges.status.*`).
- `responds_quickly` is recomputed daily by the `badge-refresh` cron into `profile_activity_stats`. The thresholds are `system_configuration.badge_fast_reply_hours` and `badge_fast_reply_min_threads`.
