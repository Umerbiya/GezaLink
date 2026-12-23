import { describe, expect, it } from 'vitest';
import { formatShortDate } from './utils';

describe('formatShortDate (dec-23 ACC-07)', () => {
  it('formats a calendar date without moving it', () => {
    expect(formatShortDate('2026-09-01')).toBe('Sep 1, 2026');
  });

  it('formats a full timestamp as its Addis Ababa day', () => {
    expect(formatShortDate('2027-02-03T11:48:15.103Z')).toBe('Feb 3, 2027');
    expect(formatShortDate('2027-02-03T22:30:00.000Z')).toBe('Feb 4, 2027'); // 01:30 the next day in Addis
  });

  it('gives back what it cannot read', () => {
    expect(formatShortDate('soon')).toBe('soon');
  });
});
