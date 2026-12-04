import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/database', () => ({ prisma: { systemConfiguration: { findFirst: vi.fn(async () => null) } } }));

import {
  SYSTEM_SETTING_DEFAULTS,
  SYSTEM_SETTING_KEYS,
  getSystemSettings,
  invalidateSystemSettings,
} from '../system-settings';

describe('system settings defaults (P4.5, reduced to one key in S2.3, plus the spot-check rate in S3.2 and the VAT rate in S4.1)', () => {
  it('is the counter-offer cap, the spot-check rate and the VAT rate, equal to the SQL defaults of _cfg()', () => {
    expect(SYSTEM_SETTING_DEFAULTS).toEqual({
      offer_counter_cap: 3, // _cfg('offer_counter_cap'), each side (S5.2 moved it from 10 to 3)
      offer_response_hours: 72, // _cfg('offer_response_hours'), how long an open offer waits (S5.2)
      spot_check_rate: 0.2, // _cfg('spot_check_rate')
      vat_rate: 0.15, // _cfg('vat_rate'), Ethiopian VAT (decision Q2)
      free_window_duration_days: 30, // _cfg('free_window_duration_days'), the free launch window's slot (S4.3)
      premium_slots_per_page: 3, // _cfg('premium_slots_per_page'), the Premium strip (S4.5)
      featured_slots_per_city: 4, // _cfg('featured_slots_per_city'), a city's Featured carousel (S4.5)
      reveal_daily_limit: 20, // _cfg('reveal_daily_limit'), phone reveals per member per day (S5.4)
    });
    expect(Object.keys(SYSTEM_SETTING_DEFAULTS).sort()).toEqual([...SYSTEM_SETTING_KEYS].sort());
  });
});

describe('getSystemSettings', () => {
  const row = (over: Record<string, unknown> = {}) => ({ findFirst: vi.fn(async () => ({ offer_counter_cap: 4, ...over })) });

  it('falls back to the defaults when there is no row', async () => {
    invalidateSystemSettings();
    expect(await getSystemSettings({ systemConfiguration: { findFirst: async () => null } } as never)).toEqual(SYSTEM_SETTING_DEFAULTS);
  });

  it('reads the newest row', async () => {
    const s = await getSystemSettings({ systemConfiguration: row() } as never);
    expect(s.offer_counter_cap).toBe(4);
  });

  it('caches the global read for 60 s and drops it on invalidate', async () => {
    const { prisma } = await import('@Gezalink/database');
    const spy = prisma.systemConfiguration.findFirst as ReturnType<typeof vi.fn>;
    invalidateSystemSettings();
    spy.mockClear();
    await getSystemSettings(undefined, 1_000);
    await getSystemSettings(undefined, 30_000);
    expect(spy).toHaveBeenCalledTimes(1);
    await getSystemSettings(undefined, 62_000);
    expect(spy).toHaveBeenCalledTimes(2);
    invalidateSystemSettings();
    await getSystemSettings(undefined, 62_001);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
