/**
 * What the address of a listing answers (S6.6): `live`, `closed`, `gone`, `hidden` or `missing`.
 *
 * It exists for the proxy. A Next page cannot choose its own status code (`notFound()` is a 404, and a streamed page is already a 200),
 * and a rented or sold listing that has been closed for more than 30 days should answer **410 Gone**, which tells a crawler the page will
 * not come back and drops it sooner than a 404. The proxy asks here, a few times a minute per listing at most (it keeps the answer), and
 * rewrites a gone listing to `/{locale}/gone` with status 410. The answer is the same fact the page itself reads, and nothing in it is private.
 */
import { NextResponse } from 'next/server';
import { getListingAvailability } from '@Gezalink/api/public/listing-detail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const state = await getListingAvailability(id);
    return NextResponse.json({ kind: state.kind }, { headers: { 'Cache-Control': 'public, max-age=30' } });
  } catch {
    // Unknown is not gone: the proxy treats a failure as "let the page decide".
    return NextResponse.json({ kind: 'unknown' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
