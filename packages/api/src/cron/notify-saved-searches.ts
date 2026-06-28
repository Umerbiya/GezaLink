import { prisma } from '@kiraylink/database';
import { searchListings, SearchFilters } from '../public/search';

export async function processSavedSearchesCron() {
  console.log('Starting saved search notification cron...');
  
  // Get all saved searches that need checking
  const savedSearches = await prisma.savedSearch.findMany();

  for (const search of savedSearches) {
    try {
      const filters = search.filters as unknown as SearchFilters;
      
      // Get the last notified date, or fallback to the creation date of the search
      const sinceDate = search.last_notified_at || search.created_at;

      // We want listings that match the search filters AND were activated AFTER sinceDate
      // For this implementation, since `searchListings` doesn't natively accept a strict `created_after` date parameter
      // we will fetch the first page of results (newest first) and filter in memory, or 
      // ideally we would modify `buildWhere` in search.ts to accept `activated_after`.
      // For now, we'll fetch limit 5 and filter.
      
      filters.sort = 'newest';
      const results = await searchListings(filters);
      
      const newMatchCount = results.items.filter(
        item => item.activated_at && new Date(item.activated_at) > sinceDate
      ).length;

      if (newMatchCount > 0) {
        // Create an InAppNotification
        // Construct the query string from filters to make a deep link
        const sp = new URLSearchParams();
        Object.entries(filters).forEach(([k, v]) => {
          if (Array.isArray(v)) {
            v.forEach(val => sp.append(`${k}[]`, String(val)));
          } else if (v !== undefined) {
            sp.append(k, String(v));
          }
        });
        const deepLink = `/listings?${sp.toString()}`;

        await prisma.inAppNotification.create({
          data: {
            recipient_id: search.profile_id,
            title: `New properties matching "${search.name}"`,
            body: `We found ${newMatchCount} new propert${newMatchCount === 1 ? 'y' : 'ies'} that match your saved search.`,
            is_read: false,
            template_id: 'saved_search_alert',
            deep_link: deepLink,
            payload: {
              type: 'saved_search_alert',
              saved_search_id: search.id,
            }
          }
        });

        // Update last_notified_at
        await prisma.savedSearch.update({
          where: { id: search.id },
          data: { last_notified_at: new Date() }
        });

        console.log(`Notified profile ${search.profile_id} for search ${search.id} (${newMatchCount} new matches)`);
      }
    } catch (err) {
      console.error(`Error processing saved search ${search.id}:`, err);
    }
  }

  console.log('Finished saved search notification cron.');
}
