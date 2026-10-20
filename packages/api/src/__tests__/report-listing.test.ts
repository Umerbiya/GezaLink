/**
 * P3.7 — the web "Report listing" action: validation, the guest/signed-in split, the rate limit and
 * idempotency for a signed-in reporter. The RPC itself is exercised in the replica run
 * (`report_listing` writes the `listing_reports` row the admin queue reads).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.fn();
const callRpc = vi.fn();
const findFirst = vi.fn();
const checkRateLimit = vi.fn(async () => undefined);

vi.mock('../auth', () => ({ getServerSession: session }));
vi.mock('../rpc', () => ({ callRpc }));
vi.mock('@Gezalink/database', () => ({ prisma: { listingReport: { findFirst } } }));
vi.mock('../public/rate-limit', () => ({ checkRateLimit, getListingReportLimit: () => ({ key: 'listing-report' }) }));

const { reportListing } = await import('../public/report-listing');

const LISTING = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-4000-8000-0000000000aa';

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue({ data: { user: { id: USER } } });
  callRpc.mockResolvedValue({ data: 'report-1', error: null });
  findFirst.mockResolvedValue(null);
});

describe('reportListing', () => {
  it('files a report through report_listing with the reasons and note', async () => {
    const res = await reportListing({ listingId: LISTING, reasons: ['wrong_price', 'wrong_price', 'duplicate'], note: ' hi ' });
    expect(res).toEqual({ data: { id: 'report-1', duplicate: false }, error: null });
    const [name, args, opts] = callRpc.mock.calls[0];
    expect(name).toBe('report_listing');
    expect(args).toEqual([
      { value: LISTING, cast: 'uuid' },
      { value: ['wrong_price', 'duplicate'], cast: 'text[]' },
      { value: 'hi', cast: 'text' },
    ]);
    expect(opts).toEqual({ allowAnonymous: true });
  });

  it('lets a guest report, rate-limited by IP (no identifier passed)', async () => {
    session.mockResolvedValue({ data: { user: null } });
    const res = await reportListing({ listingId: LISTING, reasons: ['suspected_fraud'] });
    expect(res.error).toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith({ key: 'listing-report' }, undefined);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('is idempotent for a signed-in reporter with a pending report', async () => {
    findFirst.mockResolvedValue({ id: 'existing' });
    const res = await reportListing({ listingId: LISTING, reasons: ['duplicate'] });
    expect(res).toEqual({ data: { id: 'existing', duplicate: true }, error: null });
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('refuses an empty report, an unknown reason and a bad id before any write', async () => {
    for (const input of [
      { listingId: LISTING, reasons: [] },
      { listingId: LISTING, reasons: ['nonsense'] },
      { listingId: 'nope', reasons: ['duplicate'] },
    ]) {
      expect((await reportListing(input)).error?.code).toBe('VALIDATION_ERROR');
    }
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('accepts a note with no reasons', async () => {
    expect((await reportListing({ listingId: LISTING, reasons: [], note: 'looks off' })).error).toBeNull();
  });

  it('returns RATE_LIMITED when the limiter trips, and maps a missing listing', async () => {
    checkRateLimit.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'RateLimitError' }));
    expect((await reportListing({ listingId: LISTING, reasons: ['duplicate'] })).error?.code).toBe('RATE_LIMITED');
    callRpc.mockResolvedValueOnce({ data: null, error: { message: 'not_found' } });
    expect((await reportListing({ listingId: LISTING, reasons: ['duplicate'] })).error?.code).toBe('NOT_FOUND');
  });
});
