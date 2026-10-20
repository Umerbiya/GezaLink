import 'server-only';
import { prisma, Prisma } from '@Gezalink/database';
import { transitionListing } from '../listing-transition';

// ============================================================================
// RESERVE EXPIRY / 72h TTL CRON  (§6 two-tier reserve, Phase 3)
// ============================================================================
//
// Schedule: hourly.
//
// A Tier-2 `reserved` single-unit listing has a 72h TTL to reach a closed deal
// (Listing.reserved_deadline_at, stamped at the first tenant's signature). If
// that deadline passes with NO ListingTransaction yet, the reservation lapsed —
// reopen the listing and revive its suspended backup-offer queue.
//
//
// Reopen = back to `active` (matching report_fall_through's clean reopen), clear
// the reserve fields, then send ONE consolidated notification per backup tenant
// and clear their backup_queued_at so their offers resume normal SLA aging.
//
// Each listing is handled in its own transaction with a FOR UPDATE re-check so a
// close or an extension landing mid-sweep is never clobbered.
// ============================================================================

export interface ReserveExpiryResult {
  reopened: number;
  backupsNotified: number;
}

function closedDuringReservation(reservedAt: Date | null, deals: { closed_at: Date }[]): boolean {
  return deals.some((d) => !reservedAt || d.closed_at >= reservedAt);
}

export async function runReserveExpiryCron(): Promise<ReserveExpiryResult> {
  const now = new Date();

  const candidates = await prisma.listing.findMany({
    where: {
      status: 'reserved',
      reserved_deadline_at: { lt: now },
    },
    // A listing can be dealt more than once (Phase 2.8): only a deal closed during
    // THIS reservation means it actually closed. Earlier deals are history.
    select: { id: true, reserved_at: true, listing_transaction: { select: { closed_at: true } } },
  });
  const sweepable = candidates.filter((c) => !closedDuringReservation(c.reserved_at, c.listing_transaction));
  if (sweepable.length === 0) return { reopened: 0, backupsNotified: 0 };

  let reopened = 0;
  let backupsNotified = 0;

  for (const { id } of sweepable) {
    const swept = await prisma.$transaction(async (tx) => {
      // Re-lock + re-check under the row lock: a close or extendReservation may
      // have landed between the scan above and here.
      const locked = await tx.$queryRaw<{ status: string; reserved_at: Date | null; reserved_deadline_at: Date | null }[]>(
        Prisma.sql`SELECT status, reserved_at, reserved_deadline_at FROM listings WHERE id = ${id}::uuid FOR UPDATE`,
      );
      const l = locked[0];
      if (!l || l.status !== 'reserved' || !l.reserved_deadline_at || l.reserved_deadline_at >= now) return 0;

      const txns = await tx.listingTransaction.findMany({ where: { listing_id: id }, select: { closed_at: true } });
      if (closedDuringReservation(l.reserved_at, txns)) return 0; // closed after the scan — leave it.

      await transitionListing(tx, id, 'active', 'reserved');
      await tx.listing.update({
        where: { id },
        data: { reserved_at: null, reserved_deadline_at: null, reservation_extension_used: false },
      });

      const backups = await tx.offer.findMany({
        where: { listing_id: id, backup_queued_at: { not: null } },
        select: { id: true, customer: { select: { profile_id: true } } },
      });
      if (backups.length > 0) {
        await tx.offer.updateMany({
          where: { listing_id: id, backup_queued_at: { not: null } },
          data: { backup_queued_at: null },
        });
        // Consolidated: one notification per backup tenant (each holds ≤1 offer
        // per listing), not one per offer round.
        await tx.inAppNotification.createMany({
          data: backups.filter((b) => b.customer.profile_id).map((b) => ({
            recipient_id: b.customer.profile_id as string,
            template_id: 'reservation_lapsed',
            payload: { offer_id: b.id, listing_id: id } as Prisma.InputJsonValue,
            title: 'Listing available again',
            body: 'A reservation on a listing you offered on lapsed — the listing is open again and your offer is active.',
            deep_link: `/offers/${b.id}`,
          })),
        });
      }
      return backups.length + 1; // +1 sentinel so caller can tally reopened
    });

    if (swept > 0) {
      reopened += 1;
      backupsNotified += swept - 1;
    }
  }

  console.log(`[cron/reserve-expiry] reopened=${reopened} backupsNotified=${backupsNotified}`);
  return { reopened, backupsNotified };
}
