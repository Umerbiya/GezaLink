# `identity` module (M1)

Accounts, sign-in, lister identity and agency profiles, ID/licence verification, badges, push-token registry, user blocks.

| | |
|---|---|
| **Owns (tables)** | `profiles`, `agency_profiles`, `verifications`, `profile_activity_stats`, Better Auth `ba_*`, `device_push_tokens`, `user_blocks` |
| **Depends on** | none |

Source: `docs/nov_30/master_plan.md` §4. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints). Built so far: verification and badges (S3.4, spec `listing-lifecycle.md` §3, decision D17, spec `roles-and-permissions.md` §5). Accounts and agency profiles arrive with S3.5. The staff view of people (S6.2): `users-admin.ts` (list, a person's page, the one status door `_set_profile_status`), `staff.ts` (the staff list and `_staff_assign`) and `access.ts` (the deny-list and session stamps after a commit).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts` (`hasTrustBadge`, `getProfileBadges`, ...), never the tables and never `queries.ts` directly.
- **No bare `prisma`.** Every function takes the `Tx` from `withUser(identity, tx => …)` (`../../core/tx.ts`). A bare call runs as `service_role` and bypasses RLS without an error.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` function, with one allow and one deny test per matrix key. A public read carries `// permissions: n/a — <reason>` instead.
- **Status changes only through `transitions.ts`**, the TS door to the SQL transition guard (`_move_verification`). Never a bare `UPDATE … SET status`.
- **A trust badge is derived, never stored.** The one SQL derivation is `_profile_trust_badges` (approved, not expired); `badges.ts` is the only place TypeScript reads it. No `is_verified` column anywhere: `__tests__/no-verified-flags.test.ts`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/identity.ts` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## Files

| File | Purpose |
|---|---|
| `verification.ts` | The lister's side: `requestEvidenceUpload`, `submitVerification`, `listMyVerifications`; the moderator's reads: `listVerificationQueue`, `getVerificationCounts`, `getVerificationDetail`, `getEvidenceLinks`. Storage is injected (`VerificationDeps`) so it is tested without R2. |
| `transitions.ts` | The three doors: `approveVerification`, `rejectVerification`, `revokeVerification` (SQL `_move_verification`: guarded status, reviewer columns, audit row and notice together). |
| `agency.ts` | The agency account (S3.5): `becomeAgency`, `updateAgency`, `getMyAgency`, `isSlugAvailable`, over the SQL doors `become_agency` / `update_agency_profile` (matrix key `agency.manage`). The public reads are `public_agency_page` / `public_lister_page` (SQL), used by `public/lister-profile.ts`. |
| `badges.ts` | `getTrustBadges`, `hasTrustBadge`, `getProfileBadges`, `getListingBadges`, and the badge vocabulary. |
| `rules.ts` | Pure: kinds, accepted documents (Q5), reason codes, evidence keys, `compareNames`, date helpers. |
| `service.ts` | The stable import point a contract handler or Server Action uses. |
| `queries.ts` | Read models. No authorization of its own. |
| `actions.ts` | `'use server'` wrappers for the portal's `/admin/verifications`: thin, `runAsSessionActor`. |
| `index.ts` | The module's public surface. |
| `__tests__/` | `rules.test.ts` (pure), `*.db.test.ts` (submit, review, badges, cron) as the real roles, `helpers.ts` (fixtures, a fake bucket). |

System writers with no actor (service role only, not in this module): `_record_phone_verification` (called by `@Gezalink/auth` after an OTP), `_expire_verifications` and `_remind_verification_expiry` (`packages/api/src/cron/verification-expiry.ts`), `_refresh_profile_activity_stats` (`cron/badge-refresh.ts`).

Contracts for this module live in `packages/core-sdk/src/contracts/identity.ts` and its routes in `apps/api/src/routes/v1/contracts.ts`. The moderator doors have no REST endpoint: only the portal's console takes them.
