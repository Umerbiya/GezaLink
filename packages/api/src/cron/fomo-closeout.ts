import prisma from '@kiraylink/database/client';
import { revalidatePublicCache } from '../cache-revalidation';
import { PUBLIC_CACHE_TAGS } from '../cache-tags';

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
    },
    select: { id: true, status: true },
  });

  const results = await Promise.allSettled(
    expiredListings.map((listing) =>
      prisma.$transaction(async (tx) => {
        // Update listing
        await tx.listing.update({
          where: { id: listing.id },
          data: {
            status: 'closed',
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
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]);
  }

  console.log(`[cron/fomo-closeout] closed=${closedCount}`);

  return {
    closed: closedCount,
    timestamp: now.toISOString(),
  };
}
