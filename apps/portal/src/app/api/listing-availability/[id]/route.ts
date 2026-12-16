/**
 * What the address of a listing answers (S6.6): `live`, `closed`, `gone`, `hidden` or `missing`.
 *
 * It exists for the proxy. A Next page cannot choose its own status code (`notFound()` is a 404, and a streamed page is already a 200),
 * and a rented or sold listing that has been closed for more than 30 days should answer **410 Gone**, which tells a crawler the page will
 * not come back and drops it sooner than a 404. A hidden or unknown listing needs the proxy too: the page's `notFound()` is a 200 once the
 * route's `loading.tsx` has streamed (dec-13 F4b). The proxy asks here (it keeps a `gone` answer for minutes and any other for seconds) and
 * rewrites a gone listing to `/{locale}/gone` with status 410, a hidden or unknown one to `/{locale}/listing-unavailable` with 404.
 * The answer is the same fact the page itself reads, and nothing in it is private. It is `no-store`: a take-down must not wait on a cache
 * between here and the proxy (the old `max-age=30` was one more place a removed listing could look live).
 */
import { NextResponse } from 'next/server';
import { getListingAvailability } from '@Gezalink/api/public/listing-detail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const state = await getListingAvailability(id);
    return NextResponse.json({ kind: state.kind }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    // Unknown is not gone: the proxy treats a failure as "let the page decide".
    return NextResponse.json({ kind: 'unknown' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
