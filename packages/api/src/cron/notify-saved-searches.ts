import { prisma } from '@Gezalink/database';
import { alertFrequencyOf, isAlertDue, type SavedSearchAlertFields } from '@Gezalink/core-sdk/saved-searches';
import { buildWhere, SearchFilters } from '../public/search';
import { sendNotification } from '../notify-core';

/**
 * Saved-search new-match alerts (W59 / F2). For each `SavedSearch`, count the
 * listings that match its stored filters AND were activated since the last alert
 * (or since the search was saved). If any, send `saved_search.alert` (S5.5: the
 * bell row and the push, unless the person switched them off) and advance `last_notified_at`.
 *
 * S6.3: a search carries how often it may alert (`alert_frequency` in its filters: instant, daily, weekly or off;
 * `@Gezalink/core-sdk/saved-searches`). The job still runs hourly, so a daily or weekly search is skipped here until its gap has
 * passed and nothing is counted: `last_notified_at` moves only when an alert is sent, so a search with no new match is checked again
 * the next hour and alerts as soon as a match exists and the gap is over.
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
      const filters = (search.filters ?? {}) as SearchFilters & SavedSearchAlertFields;

      // Parity with mobile (`saved-searches-repo`): the `notify` flag is folded
      // into the filters jsonb and defaults to on when absent. Honour an explicit
      // opt-out (`alertFrequencyOf` reads it as `off`), and the chosen frequency.
      const frequency = alertFrequencyOf(filters);

      // New = activated after the last alert, or after the search was saved.
      const sinceDate = search.last_notified_at ?? search.created_at;
      if (!isAlertDue(frequency, sinceDate, new Date())) continue;

      const newMatchCount = await prisma.listing.count({
        where: {
          ...buildWhere(filters),
          activated_at: { gt: sinceDate },
        },
      });

      if (newMatchCount === 0) continue;

      // The bell row, the push, the person's language and their saved-search preference are `notifications.send`'s (key `saved_search.alert`).
      // It runs first: when it throws, `last_notified_at` does not move and the next run tries this search again.
      await sendNotification('saved_search.alert', search.profile_id, { search_name: search.name, count: newMatchCount }, {
        entityId: search.id,
        // a retry of this very run (the update below failed) does not send the same alert twice
        dedupeKey: `saved_search:${search.id}:${sinceDate.getTime()}`,
      });

      await prisma.savedSearch.update({
        where: { id: search.id },
        data: { last_notified_at: new Date() },
      });

      console.log(`Notified profile ${search.profile_id} for search ${search.id} (${newMatchCount} new matches)`);
    } catch (err) {
      console.error(`Error processing saved search ${search.id}:`, err);
    }
  }

  console.log('Finished saved search notification cron.');
}
