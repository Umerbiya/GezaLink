import prisma from '@Gezalink/database/client';
import { transitionListing } from '../listing-transition';

export interface FomoCloseoutResult {
  closed: number;
  timestamp: string;
}

export async function processFomoCloseoutCron(): Promise<FomoCloseoutResult> {
  const now = new Date();

  // Find all listings where FOMO has expired
  const expiredListings = await prisma.listing.findMany({
    where: {
      status: { in: ['rented', 'sold'] },
      expires_at: { lte: now },
      deleted_at: null,
      // P3.1: a deal still awaiting verification or correction can be abandoned, which reopens
      // the listing. Closing it out from under that would leave nothing to reopen.
      listing_transaction: {
        none: { verification_status: { in: ['pending_financial_verification', 'correction_requested'] } },
      },
    },
    select: { id: true, status: true },
  });

  const results = await Promise.allSettled(
    expiredListings.map((listing) =>
      prisma.$transaction(async (tx) => {
        // Update listing
        await transitionListing(tx, listing.id, 'closed');
        await tx.listing.update({
          where: { id: listing.id },
          data: {
            is_public: false,
            expires_at: null,
          },
        });

        // Write audit log
        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'listing',
            entity_id: listing.id,
            actor_id: null,
            old_value: { status: listing.status },
            new_value: { status: 'closed' },
          },
        });
      })
    )
  );

  const failed = results.filter((r) => r.status === 'rejected');
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.error(`[cron/fomo-closeout] Failed listing ${expiredListings[i].id}:`, r.reason);
    }
  });

  const closedCount = results.filter((r) => r.status === 'fulfilled').length;

  // §5.7 — FOMO close-out flips listings to non-public; refresh public caches.
  if (closedCount > 0) {
  }

  console.log(`[cron/fomo-closeout] closed=${closedCount}`);

  return {
    closed: closedCount,
    timestamp: now.toISOString(),
  };
}
