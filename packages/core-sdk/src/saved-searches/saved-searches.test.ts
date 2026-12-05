import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_FREQUENCIES, alertFrequencyOf, isAlertDue, isAlertFrequency, withAlertFrequency } from './index';

const T0 = new Date('2026-12-05T10:30:00Z');
const after = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

describe('alertFrequencyOf', () => {
  it('reads each of the four names', () => {
    for (const f of ALERT_FREQUENCIES) expect(alertFrequencyOf({ alert_frequency: f })).toBe(f === 'off' ? 'off' : f);
  });
  it('defaults a row written before the choice existed to instant', () => {
    expect(alertFrequencyOf({})).toBe('instant');
    expect(alertFrequencyOf(null)).toBe('instant');
    expect(alertFrequencyOf('daily')).toBe('instant');
    expect(alertFrequencyOf({ alert_frequency: 'hourly' })).toBe('instant');
    expect(alertFrequencyOf({ alert_frequency: 3 })).toBe('instant');
  });
  it('lets the apps notify switch win: false is off, whatever the frequency says', () => {
    expect(alertFrequencyOf({ notify: false, alert_frequency: 'daily' })).toBe('off');
    expect(alertFrequencyOf({ notify: true, alert_frequency: 'weekly' })).toBe('weekly');
    expect(alertFrequencyOf({ notify: true })).toBe('instant');
  });
});

describe('withAlertFrequency', () => {
  it('writes both keys and keeps the other filters', () => {
    expect(withAlertFrequency({ q: 'bole', bedrooms: 2 }, 'daily')).toEqual({ q: 'bole', bedrooms: 2, notify: true, alert_frequency: 'daily' });
    expect(withAlertFrequency({ q: 'bole' }, 'off')).toEqual({ q: 'bole', notify: false, alert_frequency: 'off' });
  });
  it('round-trips through alertFrequencyOf', () => {
    for (const f of ALERT_FREQUENCIES) expect(alertFrequencyOf(withAlertFrequency({}, f))).toBe(f);
  });
  it('replaces an earlier choice', () => {
    expect(alertFrequencyOf(withAlertFrequency(withAlertFrequency({}, 'off'), 'weekly'))).toBe('weekly');
  });
});

describe('isAlertDue', () => {
  it('instant is due at every run, and off never is', () => {
    expect(isAlertDue('instant', T0, T0)).toBe(true);
    expect(isAlertDue('instant', T0, after(1))).toBe(true);
    expect(isAlertDue('off', T0, after(24 * 365))).toBe(false);
  });
  it('daily waits 23 hours: one alert a day even with an hourly run', () => {
    expect(isAlertDue('daily', T0, after(1))).toBe(false);
    expect(isAlertDue('daily', T0, after(22.99))).toBe(false);
    expect(isAlertDue('daily', T0, after(23))).toBe(true);
    expect(isAlertDue('daily', T0, after(24))).toBe(true);
  });
  it('weekly waits one hour short of seven days', () => {
    expect(isAlertDue('weekly', T0, after(24 * 6))).toBe(false);
    expect(isAlertDue('weekly', T0, after(7 * 24 - 1))).toBe(true);
    expect(isAlertDue('weekly', T0, after(7 * 24))).toBe(true);
  });
});

describe('isAlertFrequency', () => {
  it('accepts exactly the four names', () => {
    expect(ALERT_FREQUENCIES.every(isAlertFrequency)).toBe(true);
    expect(isAlertFrequency('hourly')).toBe(false);
    expect(isAlertFrequency(undefined)).toBe(false);
  });
});

describe('the app copy (api-client shared/saved-search-alerts.ts) answers the same', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/saved-search-alerts.json'), 'utf8')) as {
    reads: Array<{ name: string; filters: unknown; frequency: string }>;
    writes: Array<{ name: string; filters: object; frequency: (typeof ALERT_FREQUENCIES)[number]; expected: unknown }>;
  };
  it.each(fixture.reads.map((c) => [c.name, c] as const))('reads %s', (_name, c) => {
    expect(alertFrequencyOf(c.filters)).toBe(c.frequency);
  });
  it.each(fixture.writes.map((c) => [c.name, c] as const))('writes %s', (_name, c) => {
    expect(withAlertFrequency(c.filters, c.frequency)).toEqual(c.expected);
  });
});
