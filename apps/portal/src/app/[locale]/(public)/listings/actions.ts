'use server';

import { searchListings } from '@Gezalink/api/public/search';
import { FEED_PAGE_SIZE } from '@Gezalink/core-sdk/search';
import { cursorSchema, parseFilters } from '@/lib/search-filters-schema';

/**
 * Client-callable wrapper around the `server-only` `searchListings`, used by the
 * infinite-scroll loader for pages 2+. The SSR first page is rendered directly
 * in the page component (for SEO); this only fetches subsequent cursors.
 * Input is re-validated: a Server Action receives whatever the caller posts.
 */
export async function loadMoreListings(filters: unknown, cursor: unknown) {
  const parsed = parseFilters(filters);
  const validCursor = cursorSchema.safeParse(cursor);
  if (!parsed || !validCursor.success) return { items: [], nextCursor: null };

  // The size is ours, not the caller's: the cursor of the smart search is an offset, so a page of another size would skip or repeat rows.
  const res = await searchListings(parsed, validCursor.data, FEED_PAGE_SIZE.web);
  return { items: res.items, nextCursor: res.nextCursor };
}
