import 'server-only';
import { prisma, Prisma } from '@Gezalink/database';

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
// A one-time call-center extension (extendReservation, listings.ts) can push the
// deadline out once; this cron only fires after the (possibly extended) deadline.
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

export async function runReserveExpiryCron(): Promise<ReserveExpiryResult> {
  const now = new Date();

  const candidates = await prisma.listing.findMany({
    where: {
      status: 'reserved',
      reserved_deadline_at: { lt: now },
      listing_transaction: { is: null }, // never reopen a listing that actually closed
    },
    select: { id: true },
  });
  if (candidates.length === 0) return { reopened: 0, backupsNotified: 0 };

  let reopened = 0;
  let backupsNotified = 0;

  for (const { id } of candidates) {
    const swept = await prisma.$transaction(async (tx) => {
      // Re-lock + re-check under the row lock: a close or extendReservation may
      // have landed between the scan above and here.
      const locked = await tx.$queryRaw<{ status: string; reserved_deadline_at: Date | null }[]>(
        Prisma.sql`SELECT status, reserved_deadline_at FROM listings WHERE id = ${id}::uuid FOR UPDATE`,
      );
      const l = locked[0];
      if (!l || l.status !== 'reserved' || !l.reserved_deadline_at || l.reserved_deadline_at >= now) return 0;

      const txn = await tx.listingTransaction.findUnique({ where: { listing_id: id }, select: { id: true } });
      if (txn) return 0; // closed after the scan — leave it.

      await tx.listing.update({
        where: { id },
        data: { status: 'active', reserved_at: null, reserved_deadline_at: null, reservation_extension_used: false },
      });

      const backups = await tx.offer.findMany({
        where: { listing_id: id, backup_queued_at: { not: null } },
        select: { id: true, tenant_id: true },
      });
      if (backups.length > 0) {
        await tx.offer.updateMany({
          where: { listing_id: id, backup_queued_at: { not: null } },
          data: { backup_queued_at: null },
        });
        // Consolidated: one notification per backup tenant (each holds ≤1 offer
        // per listing), not one per offer round.
        await tx.inAppNotification.createMany({
          data: backups.map((b) => ({
            recipient_id: b.tenant_id,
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
