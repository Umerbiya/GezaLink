/**
 * Search suggestions for the smart search box (flag `v2_smart_search`; docs/architecture/search.md).
 *
 * A GET route rather than a Server Action: the box cancels the request for text the visitor has since changed (`AbortController`), and the
 * same text from many visitors can be answered by a shared cache for a minute. Nothing in the answer is private: place names, live counts
 * and the titles of discoverable listings. With the flag off it answers `enabled: false` and the box keeps the legacy suggestions.
 */
import { NextResponse } from 'next/server';
import { smartSuggest } from '@Gezalink/api/public/search';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get('q') ?? '';
  const result = await smartSuggest(q.slice(0, 100));
  return NextResponse.json(result, {
    headers: {
      // Short and shared: a count may be a minute old; an off flag is re-read within the minute too.
      'Cache-Control': result.enabled ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=60' : 'no-store',
    },
  });
}
