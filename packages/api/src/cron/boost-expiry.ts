import prisma from '@kiraylink/database/client';
import { revalidatePublicCache } from '../cache-revalidation';
import { PUBLIC_CACHE_TAGS } from '../cache-tags';

// ============================================================================
// BOOST EXPIRY CRON SERVICE
// ============================================================================
//
// From 02_schema.md §2 (ListingBoostRecord):
//   "A cron job must read expires_at and flip Listing.is_boosted = false on expiry."
//
// Correct query (per product spec):
//   WHERE listing.is_boosted = true
//   AND   ListingBoostRecord.expires_at <= NOW()
//
// NOTE: ListingBoostRecord.status is a PaymentStatus enum
// (pending | confirmed | failed | refunded) — it tracks payment state,
// NOT whether the boost window is currently live. We do NOT filter on it here.
// The source of truth for "is this listing currently boosted?" is
// Listing.is_boosted = true. We then find any associated boost record
// whose expires_at has passed to identify listings that need to be unboosted.
//
// Logic:
//   1. Find all listings where is_boosted = true
//      AND at least one associated boost record has expires_at <= NOW()
//   2. For each such listing, check if any OTHER boost record still has
//      expires_at > NOW() (a second overlapping boost that is still live)
//   3. If none remain live, flip Listing.is_boosted = false
//
// All writes happen inside a single Prisma $transaction to maintain consistency.
//
// Advisory lock ID: 2002
// Schedule: hourly  ("0 * * * *")

export interface BoostExpiryResult {
  listingsChecked: number;
  listingsUnboosted: number;
  timestamp: string;
}

export async function processBoostExpiryCron(): Promise<BoostExpiryResult> {
  const now = new Date();

  // Find all currently-boosted listings that have at least one expired boost record
  const boostedListingsWithExpiry = await prisma.listing.findMany({
    where: {
      is_boosted: true,
      boost_records: {
        some: {
          expires_at: { not: null, lte: now },
        },
      },
    },
    select: {
      id: true,
    },
  });

  if (boostedListingsWithExpiry.length === 0) {
    return { listingsChecked: 0, listingsUnboosted: 0, timestamp: now.toISOString() };
  }

  let listingsUnboosted = 0;

  await prisma.$transaction(async (tx) => {
    for (const listing of boostedListingsWithExpiry) {
      // Check if any boost record for this listing is still live (expires in the future)
      const remainingLiveBoost = await tx.listingBoostRecord.findFirst({
        where: {
          listing_id: listing.id,
          expires_at: { gt: now },
        },
        select: { id: true },
      });

      if (!remainingLiveBoost) {
        // No live boost window remains — unboost the listing
        await tx.listing.update({
          where: { id: listing.id },
          data: { is_boosted: false },
        });
        listingsUnboosted++;
      }
    }
  });

  // §5.7 — boost deactivation changes the "Featured Listings" set/ordering.
  if (listingsUnboosted > 0) {
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings, PUBLIC_CACHE_TAGS.featured]);
  }

  console.log(
    `[cron/boost-expiry] checked=${boostedListingsWithExpiry.length} unboosted=${listingsUnboosted}`,
  );

  return {
    listingsChecked: boostedListingsWithExpiry.length,
    listingsUnboosted,
    timestamp: now.toISOString(),
  };
}
