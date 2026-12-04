import { describe, expect, it } from '@jest/globals';

import { clockTime, dayHeading, errorCode, listTime, newClientId, retryDelayMs, resolveQuickReplies, withinEditWindow } from '@/lib/inbox';

describe('inbox helpers (app)', () => {
  it('makes a UUID-shaped client id, different each time', () => {
    const a = newClientId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newClientId()).not.toBe(a);
  });

  it('reads the bare code a repo threw, and calls anything else a network failure', () => {
    expect(errorCode({ message: 'conversation_closed' })).toBe('conversation_closed');
    expect(errorCode({ message: 'Network request failed' })).toBe('network_error');
    expect(errorCode(new Error('boom'))).toBe('network_error');
    expect(errorCode(null)).toBe('network_error');
  });

  it('allows an edit for five minutes after sending', () => {
    const sent = Date.parse('2026-12-05T10:00:00Z');
    expect(withinEditWindow('2026-12-05T10:00:00Z', sent + 299_000)).toBe(true);
    expect(withinEditWindow('2026-12-05T10:00:00Z', sent + 300_000)).toBe(false);
  });

  it('shares the queue and quick-reply rules with the portal', () => {
    expect(retryDelayMs(1)).toBe(2000);
    expect(retryDelayMs(9)).toBe(30_000);
    expect(resolveQuickReplies(null, 'en')).toHaveLength(3);
  });
});

describe('inbox times (Addis Ababa, UTC+3)', () => {
  it('shows the clock time and the day heading in Addis Ababa', () => {
    expect(clockTime('2026-12-05T11:05:00Z')).toBe('14:05');
    expect(clockTime('2026-12-04T21:30:00Z')).toBe('00:30');
    expect(dayHeading('2026-12-05')).toBe('Sat, Dec 5, 2026');
  });

  it('shows the time for today and the date for another day', () => {
    const now = Date.parse('2026-12-05T10:00:00Z');
    expect(listTime('2026-12-05T08:15:00Z', now)).toBe('11:15');
    expect(listTime('2026-12-03T08:15:00Z', now)).toBe('Dec 3');
    // 21:30 UTC on Dec 4 is already Dec 5 in Addis Ababa.
    expect(listTime('2026-12-04T21:30:00Z', now)).toBe('00:30');
  });
});
