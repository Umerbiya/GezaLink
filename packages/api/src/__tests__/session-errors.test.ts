import { describe, it, expect } from 'vitest';
import { UNAUTHENTICATED, isUnauthenticated } from '../public/session-errors';

// Session-drift detection (auth plan Phase 6). The tenant surface returns four
// different envelope shapes; the client recovers from all of them identically.

describe('isUnauthenticated', () => {
  it('detects the bare code', () => {
    expect(isUnauthenticated(UNAUTHENTICATED)).toBe(true);
    expect(isUnauthenticated('unauthenticated')).toBe(true);
  });

  it('detects the Result envelope (showings, tenant-account)', () => {
    expect(isUnauthenticated({ error: 'UNAUTHENTICATED' })).toBe(true);
  });

  it('detects the offers envelope, which carries the raw RPC code', () => {
    expect(
      isUnauthenticated({ error: 'Please sign in to continue.', code: 'unauthenticated' }),
    ).toBe(true);
  });

  it('detects the AppError envelope', () => {
    expect(isUnauthenticated({ data: null, error: { code: 'UNAUTHENTICATED', status: 401 } })).toBe(
      true,
    );
  });

  it('does NOT treat a permission failure as session drift', () => {
    // A valid session that may not touch this row must stay a plain error —
    // re-opening the sign-in modal would loop the user forever.
    expect(isUnauthenticated({ error: 'UNAUTHORIZED' })).toBe(false);
    expect(isUnauthenticated({ error: { code: 'FORBIDDEN' } })).toBe(false);
  });

  it('is false for successes, other failures and junk', () => {
    expect(isUnauthenticated({ data: { offerId: 'x' } })).toBe(false);
    expect(isUnauthenticated({ error: 'DUPLICATE_SHOWING' })).toBe(false);
    expect(isUnauthenticated({ error: 'offer_too_low', code: 'offer_too_low' })).toBe(false);
    expect(isUnauthenticated({})).toBe(false);
    expect(isUnauthenticated(null)).toBe(false);
    expect(isUnauthenticated(undefined)).toBe(false);
    expect(isUnauthenticated(42)).toBe(false);
  });
});
