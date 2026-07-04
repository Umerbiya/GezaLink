import prisma from '@kiraylink/database/client';
import { revalidatePublicCache } from '../cache-revalidation';
import { PUBLIC_CACHE_TAGS } from '../cache-tags';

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
        owner: { select: { phone_number: true } },
        local_broker: { select: { profile: { select: { phone_number: true } } } },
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
        owner: { select: { phone_number: true } },
        local_broker: { select: { profile: { select: { phone_number: true } } } },
      }
    })
  ]);

  const notificationsToCreate: any[] = [];

  for (const listing of day27Listings) {
    const phone = listing.local_broker?.profile?.phone_number || listing.owner?.phone_number;
    if (phone) {
      notificationsToCreate.push({
        channel: 'in_app',
        status: 'queued',
        recipient: phone,
        template: 'listing_demotion_warning',
        entity_type: 'listing',
        entity_id: listing.id,
        payload: { listing_title: listing.title, days_remaining: 3 },
      });
    }
  }

  for (const listing of day57Listings) {
    const phone = listing.local_broker?.profile?.phone_number || listing.owner?.phone_number;
    if (phone) {
      notificationsToCreate.push({
        channel: 'in_app',
        status: 'queued',
        recipient: phone,
        template: 'listing_deletion_warning',
        entity_type: 'listing',
        entity_id: listing.id,
        payload: { listing_title: listing.title, days_remaining: 3 },
      });
    }
  }

  if (notificationsToCreate.length > 0) {
    await prisma.notificationLog.createMany({
      data: notificationsToCreate,
    });
  }

  // ── Step 1: Soft-delete listings stale for 60+ days ────────────────────────
  // Must run BEFORE the 30-day demotion step so a newly soft-deleted listing
  // isn't also counted in the demotion batch.
  //
  // SAFETY: status = 'active' filter is mandatory — rented and sold listings
  // must never be soft-deleted by this cron. They have a separate FOMO lifecycle
  // managed by the fomo-closeout cron.
  const softDeleteBatch = await prisma.listing.updateMany({
    where: {
      deleted_at: null,
      status: 'active',          // ← REQUIRED: never touch rented or sold listings
      last_renewed_at: {
        lt: sixtyDaysAgo,
      },
    },
    data: {
      deleted_at: now,
      is_demoted: true, // belt-and-suspenders — it was already demoted at day 30
    },
  });

  // ── Step 2: Demote listings stale for 30–59 days ───────────────────────────
  // Only target active, not-yet-demoted listings to avoid unnecessary DB writes.
  const demoteBatch = await prisma.listing.updateMany({
    where: {
      deleted_at: null,        // still alive
      is_demoted: false,       // not yet demoted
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

  // §5.7 — demotion (reorders search) and soft-delete (removes from public view)
  // both change the public listing set; invalidate the cached homepage aggregates.
  if (demoteBatch.count > 0 || softDeleteBatch.count > 0) {
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]);
  }

  console.log(
    `[cron/listing-lifecycle] demoted=${demoteBatch.count} soft-deleted=${softDeleteBatch.count}`,
  );

  return {
    demoted: demoteBatch.count,
    softDeleted: softDeleteBatch.count,
    timestamp: now.toISOString(),
  };
}
