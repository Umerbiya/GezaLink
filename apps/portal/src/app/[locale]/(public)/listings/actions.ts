'use server';

import { searchListings } from '@Gezalink/api/public/search';
import type { SearchFilters } from '@/lib/marketplace-types';

/**
 * Client-callable wrapper around the `server-only` `searchListings`, used by the
 * infinite-scroll loader for pages 2+. The SSR first page is rendered directly
 * in the page component (for SEO); this only fetches subsequent cursors.
 */
export async function loadMoreListings(filters: SearchFilters, cursor: string) {
  const res = await searchListings(filters as Parameters<typeof searchListings>[0], cursor);
  return { items: res.items, nextCursor: res.nextCursor };
}
