import prisma from '@Gezalink/database/client';
import { notifyInApp } from '../notifications';
import { transitionListings } from '../listing-transition';

// ============================================================================
// LISTING LIFECYCLE CRON SERVICE
// ============================================================================
//
// Implements the 30/60-day renewal rule from 02_schema.md §6:
//
//  30-day demotion:
//    WHERE last_renewed_at < NOW() - 30 days
//    AND   deleted_at IS NULL
//    AND   status = 'active'
//    SET   is_demoted = true
//    (does NOT change ListingStatus)
//
//  60-day soft-delete:
//    WHERE last_renewed_at < NOW() - 60 days
//    AND   deleted_at IS NULL
//    SET   deleted_at = NOW()
//    (is_demoted stays true — irrelevant, listing is gone from public view)
//
// Advisory lock ID: 2001
// Schedule: daily at 02:00 UTC  ("0 2 * * *")

export interface ListingLifecycleResult {
  expired: number;
  demoted: number;
  softDeleted: number;
  timestamp: string;
}

export async function processListingLifecycleCron(): Promise<ListingLifecycleResult> {
  const now = new Date();

  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const sixtyDaysAgo = new Date(now);
  sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

  // ── Step 0: Warning Notifications (Day 27 & Day 57) ──────────────────────
  const [day27Listings, day57Listings] = await Promise.all([
    prisma.listing.findMany({
      where: {
        status: 'active',
        deleted_at: null,
        is_demoted: false,
        last_renewed_at: {
          lt: new Date(now.getTime() - 27 * 24 * 60 * 60 * 1000),
          gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
        }
      },
      include: {
        owner: { select: { id: true } },
        local_broker: { select: { id: true } },
      }
    }),
    prisma.listing.findMany({
      where: {
        status: 'active',
        deleted_at: null,
        last_renewed_at: {
          lt: new Date(now.getTime() - 57 * 24 * 60 * 60 * 1000),
          gte: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000),
        }
      },
      include: {
        owner: { select: { id: true } },
        local_broker: { select: { id: true } },
      }
    })
  ]);

  // Renewal (day 27) and final-warning (day 57) notices → the owner/broker's
  // mobile notification center + Expo push. Broker profile takes precedence.
  // notifyInApp is best-effort per recipient so one bad row can't abort the cron.
  for (const listing of day27Listings) {
    const recipientId = listing.local_broker?.id ?? listing.owner?.id;
    if (recipientId) {
      await notifyInApp({
        recipientId,
        template: 'listing_demotion_warning',
        title: 'Renew Your Listing',
        body: `"${listing.title}" will drop in search in 3 days. Renew now to keep it visible.`,
        deepLink: `/listing/${listing.id}`,
        entityType: 'listing',
        entityId: listing.id,
        payload: { listing_title: listing.title, days_remaining: 3 },
      });
    }
  }

  for (const listing of day57Listings) {
    const recipientId = listing.local_broker?.id ?? listing.owner?.id;
    if (recipientId) {
      await notifyInApp({
        recipientId,
        template: 'listing_deletion_warning',
        title: 'Listing Expiring Soon',
        body: `"${listing.title}" will be removed in 3 days unless you renew it.`,
        deepLink: `/listing/${listing.id}`,
        entityType: 'listing',
        entityId: listing.id,
        payload: { listing_title: listing.title, days_remaining: 3 },
      });
    }
  }

  // ── Step 1: Expire listings whose expires_at has passed ───────────────────
  // expires_at is set to last_renewed_at + 30 days by approveListing/renewListing.
  // Nothing else transitions active → expired, so without this step listings
  // stay 'active' indefinitely past their expiry date.
  //
  // Must run BEFORE the demotion and soft-delete steps so those steps can
  // operate on both 'active' and 'expired' listings consistently.
  const dueToExpire = await prisma.listing.findMany({
    where: {
      deleted_at: null,
      status: 'active',
      expires_at: { lt: now },
    },
    select: { id: true },
  });
  // Through _transition_listings (P2.1), which only moves rows still `active`: a listing
  // renewed or closed between the read above and the write is skipped, not overwritten.
  const expireBatch = {
    count: await transitionListings(prisma, dueToExpire.map((l) => l.id), 'expired', 'active'),
  };

  // ── Step 2: Soft-delete listings stale for 60+ days ────────────────────────
  // Must run BEFORE the 30-day demotion step so a newly soft-deleted listing
  // isn't also counted in the demotion batch.
  //
  // Includes 'expired' because a listing that passed expires_at (Step 1 above)
  // will be 'expired' by the time it reaches 60 days since last_renewed_at.
  // SAFETY: never touch 'rented'/'sold' — those have a separate FOMO lifecycle.
  const softDeleteBatch = await prisma.listing.updateMany({
    where: {
      deleted_at: null,
      status: { in: ['active', 'expired'] },
      last_renewed_at: {
        lt: sixtyDaysAgo,
      },
    },
    data: {
      deleted_at: now,
      is_demoted: true, // belt-and-suspenders — it was already demoted at day 30
    },
  });

  // ── Step 3: Demote listings stale for 30–59 days ───────────────────────────
  // Only target active, not-yet-demoted listings to avoid unnecessary DB writes.
  // Expired listings (already past expires_at) are excluded — demotion is moot
  // once a listing is no longer publicly visible.
  const demoteBatch = await prisma.listing.updateMany({
    where: {
      deleted_at: null,
      is_demoted: false,
      status: 'active',
      last_renewed_at: {
        lt: thirtyDaysAgo,
        gte: sixtyDaysAgo,     // avoid double-hitting the just-soft-deleted batch
      },
    },
    data: {
      is_demoted: true,
    },
  });

  // §5.7 — expiry, demotion, and soft-delete all change the public listing set.
  if (expireBatch.count > 0 || demoteBatch.count > 0 || softDeleteBatch.count > 0) {
  }

  console.log(
    `[cron/listing-lifecycle] expired=${expireBatch.count} demoted=${demoteBatch.count} soft-deleted=${softDeleteBatch.count}`,
  );

  return {
    expired: expireBatch.count,
    demoted: demoteBatch.count,
    softDeleted: softDeleteBatch.count,
    timestamp: now.toISOString(),
  };
}
