import { prisma } from '@Gezalink/database';
import { buildWhere, SearchFilters } from '../public/search';
import { sendExpoPush } from '../push';

/**
 * Saved-search new-match alerts (W59 / F2). For each `SavedSearch`, count the
 * listings that match its stored filters AND were activated since the last alert
 * (or since the search was saved). If any, write an in-app notification, fire a
 * best-effort push, and advance `last_notified_at`.
 *
 * The match set is computed with a direct `listing.count` over `buildWhere(...)`
 * (the same predicate the public search uses) rather than paging `searchListings`
 * — so a genuinely new match can't be pushed off the first page by boosted
 * listings, and the count isn't capped at a page size.
 */
export async function processSavedSearchesCron() {
  console.log('Starting saved search notification cron...');

  const savedSearches = await prisma.savedSearch.findMany();

  for (const search of savedSearches) {
    try {
      const filters = (search.filters ?? {}) as SearchFilters & { notify?: boolean };

      // Parity with mobile (`saved-searches-repo`): the `notify` flag is folded
      // into the filters jsonb and defaults to on when absent. Honour an explicit
      // opt-out.
      if (filters.notify === false) continue;

      // New = activated after the last alert, or after the search was saved.
      const sinceDate = search.last_notified_at ?? search.created_at;

      const newMatchCount = await prisma.listing.count({
        where: {
          ...buildWhere(filters, false),
          activated_at: { gt: sinceDate },
        },
      });

      if (newMatchCount === 0) continue;

      // Web opens the results from the saved-searches page; mobile deep-links the
      // same route into its own tab.
      const deepLink = '/saved-searches';
      const title = `New properties matching "${search.name}"`;
      const body = `We found ${newMatchCount} new propert${newMatchCount === 1 ? 'y' : 'ies'} that match your saved search.`;

      await prisma.inAppNotification.create({
        data: {
          recipient_id: search.profile_id,
          title,
          body,
          is_read: false,
          template_id: 'saved_search_alert',
          deep_link: deepLink,
          payload: {
            type: 'saved_search_alert',
            saved_search_id: search.id,
          },
        },
      });

      await prisma.savedSearch.update({
        where: { id: search.id },
        data: { last_notified_at: new Date() },
      });

      // Push banner (best-effort).
      await sendExpoPush([search.profile_id], {
        title,
        body,
        data: { deepLink, template: 'saved_search_alert', savedSearchId: search.id },
      });

      console.log(`Notified profile ${search.profile_id} for search ${search.id} (${newMatchCount} new matches)`);
    } catch (err) {
      console.error(`Error processing saved search ${search.id}:`, err);
    }
  }

  console.log('Finished saved search notification cron.');
}
