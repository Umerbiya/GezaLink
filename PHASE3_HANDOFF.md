# Phase 3 Handoff — Two-Tier Reserve (§6)

Scope: the two-tier reserve replacing the deprecated single-tier hard-lock —
`under_offer` (Tier 1, soft) / `reserved` (Tier 2, hard), the backup-offer queue,
the 72h TTL + one-time extension, and the tie-break conflict path. §10 (variance
gate) and §11 (call-center on-behalf) untouched.

**Objective 0 (audited manual-verification override) shipped separately** as commit
`04cea19` before this phase, per instruction — it fixed a Phase 2 gap, not Phase 3 scope.

## Confirmed decisions (from review)

1. **Tier 2 triggers at `Agreement.status → tenant_signed`**, not at offer acceptance and
   not at code consumption. Phase 2's code-consumption-at-close is entirely unchanged.
2. **Tier 1 rivals stay fully live** — accepting an offer does not auto-decline others,
   new offers are still accepted, and multiple offers may be `accepted` in parallel. The
   "at most one accepted per single-unit" partial unique index is therefore dropped;
   exactly-one-winner is enforced at Tier 2 by a listing-row lock instead.

## What changed

### State model
- `ListingStatus.under_offer` (Tier 1) added; `reserved` (Tier 2) repurposed to trigger at
  tenant-signature. `Listing` gains `reserved_at`, `reserved_deadline_at`,
  `reservation_extension_used`. `Offer.backup_queued_at` marks a suspended backup.
- `ReservationConflict` + `ReservationConflictStatus` — the tie-break record.

### Tier 1 (accept) — `respond_offer` (marketplace-app SQL) + `submit_offer`
- Single-unit accept flips `active → under_offer` (was `→ reserved`), no auto-decline loop.
- `submit_offer` accepts listings in `active` OR `under_offer`.

### Tier 2 (first tenant signature) — `markSigned` (portal `agreements.ts`) + `_mark_agreement_signed` (partner-app SQL)
- Under a `SELECT ... FOR UPDATE` listing lock: first single-unit signer → `reserved` +
  `reserved_at` + `reserved_deadline_at = now()+72h`; every other live offer → `backup_queued_at`.
- A second signature while already `reserved` → a `ReservationConflict` row (never a silent
  overwrite). Portal and mobile mirror each other (`applyTierTwoReserveOnTenantSigned`).

### 72h TTL + extension
- `cron/reserve-expiry.ts` (hourly, `45 * * * *`, registered in wrangler.jsonc + cron-entry.ts,
  advisory-lock 2012): a `reserved` listing past its deadline with no `ListingTransaction`
  reopens to `active`, clears reserve fields, and revives + consolidated-notifies its backups.
- `extendReservation` (reservations.ts): one-time (call_center/subcity/city/super), pushes the
  deadline by 72h, burns `reservation_extension_used`.

### Backup queue
- Excluded from: `closeListingDeal` accepted-offer resolution, `offer-expiry` cron (both sweeps),
  `getAdvisorOfferQueue`, and mobile `close_broker_deal`'s offer resolution.
- Revived (flag cleared + one consolidated notification per backup tenant) on both break paths:
  `report_fall_through` (tier-aware reopen) and the reserve-expiry cron.

### Tie-break admin surface
- `/admin/reservation-conflicts` (super/city/subcity admin) + `listReservationConflicts` /
  `resolveReservationConflict` (first_wins | overridden, mandatory note).

## Discoveries / limitations affecting later phases

- **Winner-offer identification is best-effort (the offer↔agreement gap).** At Tier-2 trigger
  and at close, the "winning" offer is matched to the Agreement by the Agreement's captured
  `tenant_phone` against `Offer.tenant.phone_number` — the only available signal, since no
  direct offer↔agreement link exists until Phase 8's offer→lead bridge. If the phone doesn't
  match (free-text entry), all live offers get flagged backup and the close simply links no
  offer (Phase 1's require-if-present null path) — non-breaking, but the audit lineage is
  weaker. **Phase 8 should add a real offer_id onto the Agreement to make this exact.**
- **`resolved_overridden` is a recorded decision, not an automatic reserve transfer.** The
  listing's reserve flag stays as-is; who actually closes is still governed by Agreement-Code
  ownership at close (§9). Documented in the resolve action + UI. If ops needs the override to
  physically re-point the reserve, that's a follow-up.
- **Multiple accepted offers per single-unit listing are now valid** (Tier 1). Anything that
  previously assumed "≤1 accepted per single-unit" (the dropped index) must not reintroduce it.
- **Migration backlog is now 5 undeployed migrations** (Phase 1 ×2, Phase 2 ×1, Objective 0 ×1,
  Phase 3 ×1) plus the mobile `db/*.sql` files. `prisma migrate deploy` + hand-applying the
  mobile SQL to the shared project is still pending (you said you'd handle deploys out of band).
  Apply order matters: the Prisma migration `20260815150000_two_tier_reserve` must land before
  the mobile `2026-08-16-*` files (they reference the new columns/enum).
- **Phase 5 (variance gate) hook** is unchanged from Phase 2's note: it belongs inside
  `verifyDeal`, before commission materialization; there are now three money figures in play
  (`Agreement.agreed_amount`, `accepted_offer_amount`, `closing_price`) and `verified_via`
  (from Objective 0) to keep manual overrides out of the metric.

## Verification
- `pnpm db:generate` clean; `@Gezalink/api` + `@Gezalink/portal` type-checks pass (the only
  api error is the pre-existing, unrelated `cache-revalidation.ts`). Mobile changes are SQL-only.
- Migrations written, **not applied** to any DB in this environment.
