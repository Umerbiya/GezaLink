import { describe, expect, it } from '@jest/globals';

import { formatDateLong, formatRelativeTime } from './date';

describe('dates in Amharic', () => {
  const day = new Date(2026, 11, 24, 12).getTime();

  it('writes the month in the reader’s language', () => {
    expect(formatDateLong(day)).toBe('Dec 24, 2026');
    expect(formatDateLong(day, 'am')).toBe('ዲሴምበር 24, 2026');
  });

  it('writes the relative time in the reader’s language', () => {
    expect(formatRelativeTime(Date.now() - 5 * 60_000)).toBe('5m ago');
    expect(formatRelativeTime(Date.now() - 5 * 60_000, 'am')).toBe('ከ5 ደቂቃ በፊት');
    expect(formatRelativeTime(Date.now(), 'am')).toBe('አሁን');
  });
});
