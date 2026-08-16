# Phase 5 UI follow-up — deferred variance/integrity surfaces wired

Single commit `2718b28`. Pure view-wiring on the already-complete §10/§4
backends; the only backend edits were widening two read DTOs
(`VerificationDetail`, `ListingListItem`). No new actions, gates, or migrations.

## What was wired (the three flagged gaps)

1. **Variance-approval control** — `getVerificationDetail` now returns the
   computed `integrity_hold` reason plus `accepted_offer_amount`,
   `tenant_confirmation_status`, and `variance_approved_{at,by,reason}`. The
   finance detail view (`VerificationDetailView`) shows a prominent red
   **"Commission hold — variance approval required"** banner (visually distinct
   from the neutral pending badge) with closing-vs-accepted amounts, a green
   cleared-state note once approved, and — for **city_admin / super_admin only** —
   an **Approve variance exception** action: mandatory reason → password re-entry
   (same `PasswordReentryDialog` step-up as Verify/override) → `approveVarianceException`.
   City Finance deliberately has no approve button (matches the backend role gate;
   the approver sits a level above the sub-city relationship). This closes the one
   real dead-end — a held deal previously had no in-product unblock.

2. **Broker integrity metrics** — the broker detail page fetches
   `getBrokerIntegrityMetrics(brokerId)` and passes it to `BrokerDetail`, which
   renders a **read-only** panel (variance rate, tenant-confirmation-mismatch rate,
   dispute rate, each with its supporting counts, tinted by severity). Hidden when
   the metrics call returns null — which it does for `subcity_admin` via the
   action's own FORBIDDEN gate, so the panel is oversight-only without a second
   role check in the page. Zero-denominator rows read as "—", not a misleading 0%.

3. **Re-verification badge** — `ListingListItem` carries
   `reverification_flagged_at`; the admin listings table shows an amber
   **"Re-verify"** chip beside the status of any listing a ghost-expired offer
   flagged. (Badge only — a dedicated filter was out of scope; the chip makes it
   visibly distinguishable, which was the ask.)

## Handoff scan — other "backend done, no button" gaps

Per the request, I swept Phase 4/5 backends for the same class of gap:

- **Ghost Queue page had no nav entry (FIXED in this commit).** The Phase 5
  `/admin/call-center/ghost` page + `GhostQueuePanel` existed and were fully
  functional but unreachable — no `Sidebar.tsx` link. Added a **Ghost Queue** item
  (icon `Ghost`) after Offer Queue, gated `super_admin` / `call_center_agent` to
  match the page's own role check. Without this, the entire §4 ghost-resolution
  workflow (log attempt, on-behalf resolve, off-platform close) was orphaned.

- **`extendReservation` has no portal UI caller (STILL OPEN — out of scope).**
  The Phase 4 call-center reservation-extension action (`reservations.ts`, routed
  through the `CallCenterOnBehalfAction` audit path) is invoked from nowhere in the
  portal — only referenced in `cron/reserve-expiry.ts` comments. The reserving-
  tenant "extend the hold on their behalf" affordance was never built. Left as-is:
  it belongs to the reservation surface, not the variance surfaces this pass
  targeted. Flagging so it isn't lost.

- **Mobile `confirm_closing_amount` has no marketplace-app screen (STILL OPEN —
  mobile, out of scope).** The tenant-confirmation RPC + the SMS/in-app prompt
  fire, but `marketplace-app` has no screen that calls the RPC, so the tenant can
  be *asked* to confirm the closing amount but cannot *answer* in-app yet. This is
  a separate app (own CLAUDE.md, direct-Supabase, not this workspace). Until the
  screen lands, an unconfirmed premium close stays `pending` → holds at
  `verifyDeal` → routes to the City Admin variance approval built above, so the
  path is safe, just slower. Worth a mobile ticket.

## Verification
`@Gezalink/api` + `@Gezalink/portal` `tsc --noEmit` both clean (only the
pre-existing, unrelated `cache-revalidation.ts` error). Commit isolates the eight
touched files; the pre-existing `deal_price` hunks in `listings.ts` were kept
unstaged via a targeted patch. No migrations this pass.
