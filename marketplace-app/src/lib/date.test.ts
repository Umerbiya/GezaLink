import { describe, expect, it } from '@jest/globals';
import { addDays, formatRelativeTime, formatShortDate, relativeDayLabel, toISODate } from '@/lib/date';

describe('toISODate / addDays', () => {
  it('formats and advances dates in local time', () => {
    const d = new Date(2026, 6, 5); // 2026-07-05
    expect(toISODate(d)).toBe('2026-07-05');
    expect(toISODate(addDays(d, 3))).toBe('2026-07-08');
    expect(toISODate(addDays(d, -5))).toBe('2026-06-30');
  });
});

describe('formatShortDate', () => {
  it('renders "Wkd, Mon D"', () => {
    const d = new Date(2026, 6, 5);
    const wkd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    expect(formatShortDate('2026-07-05')).toBe(`${wkd}, Jul 5`);
  });
});

describe('relativeDayLabel', () => {
  it('labels today and tomorrow', () => {
    const today = new Date();
    expect(relativeDayLabel(today)).toBe('Today');
    expect(relativeDayLabel(addDays(today, 1))).toBe('Tomorrow');
  });
});

describe('formatRelativeTime', () => {
  it('bucketizes elapsed time', () => {
    expect(formatRelativeTime(Date.now())).toBe('just now');
    expect(formatRelativeTime(Date.now() - 5 * 60_000)).toBe('5m ago');
    expect(formatRelativeTime(Date.now() - 3 * 3_600_000)).toBe('3h ago');
    expect(formatRelativeTime(Date.now() - 2 * 86_400_000)).toBe('2d ago');
  });
});
