import { describe, expect, it } from '@jest/globals';

import { holdRecovered, MAX_AGE_MS, newestShot, parseTarget, screenFor, serializeTarget, takeRecovered } from './pending-capture';

describe('a camera shot taken while Android killed the app (dec-23 5.6)', () => {
  const target = { kind: 'listing' as const, id: 'abc' };

  it('remembers which screen asked, for a few minutes only', () => {
    const raw = serializeTarget(target, 1000);
    expect(parseTarget(raw, 1000 + MAX_AGE_MS)).toEqual({ ...target, at: 1000 });
    expect(parseTarget(raw, 1001 + MAX_AGE_MS)).toBeNull();
  });

  it('ignores a damaged or unknown note', () => {
    for (const raw of [null, '', '{', '{"kind":"other","id":"x","at":1}', '{"kind":"listing","at":1}']) {
      expect(parseTarget(raw, 2)).toBeNull();
    }
  });

  it('goes back to the screen that asked', () => {
    expect(screenFor(target)).toBe('/my-listings/abc/edit');
    expect(screenFor({ kind: 'receipt', id: 'o1' })).toBe('/orders/o1');
    expect(screenFor({ kind: 'evidence', id: 'identity' })).toBe('/verification/identity');
    expect(screenFor({ kind: 'chat', id: 'c1' })).toBe('/inbox/c1');
  });

  // React Native drops the camera's result while it restarts, so the file the camera wrote is read instead.
  it('finds the shot the camera wrote after the note, ignoring older and empty files', () => {
    const file = (uri: string, size: number, modifiedAt: number) => ({ uri, size, modifiedAt });
    expect(newestShot([file('old', 10, 100), file('empty', 0, 900), file('first', 10, 600), file('last', 10, 700)], 500)).toBe('last');
    expect(newestShot([file('old', 10, 100), file('empty', 0, 900)], 500)).toBeNull();
    expect(newestShot([], 500)).toBeNull();
  });

  it('hands the photo to that screen once, and to no other', () => {
    const assets = [{ uri: 'file:///a.jpg' }];
    holdRecovered(target, assets);
    expect(takeRecovered('receipt', 'abc')).toBeNull();
    expect(takeRecovered('listing', 'other')).toBeNull();
    expect(takeRecovered('listing', 'abc')).toEqual(assets);
    expect(takeRecovered('listing', 'abc')).toBeNull();
  });
});
