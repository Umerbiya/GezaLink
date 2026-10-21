'use server';

import { searchListings } from '@Gezalink/api/public/search';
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

  const res = await searchListings(parsed, validCursor.data);
  return { items: res.items, nextCursor: res.nextCursor };
}
