/**
 * Dec-8 M5 (BUG-006): the audit log's date range is a range of Addis Ababa days, not of the server's. A `date_to` of 2026-12-31 ends at
 * 23:59:59.999 in Addis (UTC+03:00, no daylight saving), which is 20:59:59.999Z; `setHours` on a UTC server ended it three hours late.
 */
import { describe, expect, it } from 'vitest';

import { ADDIS_ABABA_OFFSET, addisDayEnd, addisDayStart } from '../modules/admin/rules';

describe('addisDayEnd / addisDayStart', () => {
  it('ends 2026-12-31 at 20:59:59.999Z', () => {
    expect(addisDayEnd('2026-12-31')?.toISOString()).toBe('2026-12-31T20:59:59.999Z');
  });
  it('starts 2026-12-31 at 21:00Z of the day before', () => {
    expect(addisDayStart('2026-12-31')?.toISOString()).toBe('2026-12-30T21:00:00.000Z');
  });
  it('is the same offset in July (no daylight saving)', () => {
    expect(ADDIS_ABABA_OFFSET).toBe('+03:00');
    expect(addisDayStart('2026-07-01')?.toISOString()).toBe('2026-06-30T21:00:00.000Z');
    expect(addisDayEnd('2026-07-01')?.toISOString()).toBe('2026-07-01T20:59:59.999Z');
  });
  it('a day is exactly 24 hours less one millisecond from start to end', () => {
    const start = addisDayStart('2026-12-08')!;
    const end = addisDayEnd('2026-12-08')!;
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000 - 1);
  });
  it('takes the date part of a full ISO string', () => {
    expect(addisDayEnd('2026-12-31T10:00:00.000Z')?.toISOString()).toBe('2026-12-31T20:59:59.999Z');
  });
  it('refuses a value that is no calendar day', () => {
    for (const bad of ['', 'yesterday', '2026-13-01', '2026-02-31', '31/12/2026']) {
      expect(addisDayStart(bad)).toBeNull();
      expect(addisDayEnd(bad)).toBeNull();
    }
  });
  it('a date_to before date_from makes an empty range (start after end), never a swapped one', () => {
    expect(addisDayStart('2026-12-10')!.getTime()).toBeGreaterThan(addisDayEnd('2026-12-01')!.getTime());
  });
});
