import { describe, expect, it } from '@jest/globals';
import {
  addDays,
  daysAgoAddis,
  formatAppointmentDate,
  formatAppointmentDateLong,
  formatAppointmentTime,
  formatRelativeTime,
  formatShortDate,
  relativeDayLabel,
  toISODate,
} from '@/lib/date';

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

describe('formatAppointmentDate / formatAppointmentDateLong', () => {
  it('labels today/tomorrow and falls back to a weekday date', () => {
    const now = Date.now();
    expect(formatAppointmentDate(now)).toBe('Today');
    expect(formatAppointmentDateLong(now)).toBe('Today');
    expect(formatAppointmentDate(now + 24 * 3_600_000)).toBe('Tomorrow');

    const future = addDays(new Date(), 5).getTime();
    const d = new Date(future);
    const wkdShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    const wkdLong = [
      'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
    ][d.getDay()];
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    const expectedShort = `${wkdShort}, ${months[d.getMonth()]} ${d.getDate()}`;
    const expectedLong = `${wkdLong}, ${months[d.getMonth()]} ${d.getDate()}`;
    expect(formatAppointmentDate(future)).toBe(expectedShort);
    expect(formatAppointmentDateLong(future)).toBe(expectedLong);
  });
});

describe('formatAppointmentTime', () => {
  it('formats 12-hour local time with zero-padded minutes', () => {
    const d = new Date(2026, 6, 5, 0, 5);
    expect(formatAppointmentTime(d.getTime())).toBe('12:05 AM');
    d.setHours(12, 0);
    expect(formatAppointmentTime(d.getTime())).toBe('12:00 PM');
    d.setHours(15, 30);
    expect(formatAppointmentTime(d.getTime())).toBe('3:30 PM');
    d.setHours(9, 7);
    expect(formatAppointmentTime(d.getTime())).toBe('9:07 AM');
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

describe('daysAgoAddis', () => {
  it('counts whole Addis Ababa (fixed UTC+3) calendar days elapsed', () => {
    expect(daysAgoAddis(new Date().toISOString())).toBe(0);
    expect(daysAgoAddis(new Date(Date.now() - 86_400_000).toISOString())).toBe(1);
    expect(daysAgoAddis(new Date(Date.now() - 2 * 86_400_000).toISOString())).toBe(2);
    expect(daysAgoAddis(new Date(Date.now() - 45 * 86_400_000).toISOString())).toBe(45);
  });

  it('clamps future or unparsable timestamps to 0 instead of going negative', () => {
    expect(daysAgoAddis(new Date(Date.now() + 86_400_000).toISOString())).toBe(0);
    expect(daysAgoAddis('not-a-date')).toBe(0);
  });
});
