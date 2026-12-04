import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/database', () => ({ prisma: { systemConfiguration: { findFirst: vi.fn(async () => null) } } }));

import {
  SYSTEM_SETTING_BOUNDS,
  SYSTEM_SETTING_DEFAULTS,
  SYSTEM_SETTING_KEYS,
  getSystemSettings,
  invalidateSystemSettings,
  validateSettingsPatch,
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
    expect(Object.keys(SYSTEM_SETTING_BOUNDS).sort()).toEqual([...SYSTEM_SETTING_KEYS].sort());
  });

  it('every default sits inside its own bounds', () => {
    for (const k of SYSTEM_SETTING_KEYS) {
      const b = SYSTEM_SETTING_BOUNDS[k];
      expect(SYSTEM_SETTING_DEFAULTS[k], k).toBeGreaterThanOrEqual(b.min);
      expect(SYSTEM_SETTING_DEFAULTS[k], k).toBeLessThanOrEqual(b.max);
    }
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

describe('validateSettingsPatch', () => {
  it('accepts an in-range value', () => {
    expect(validateSettingsPatch({ offer_counter_cap: 3 })).toEqual({ data: { offer_counter_cap: 3 } });
  });
  it('rejects out-of-range, fractional-integer and non-numeric values', () => {
    expect('error' in validateSettingsPatch({ offer_counter_cap: 0 })).toBe(true);
    expect('error' in validateSettingsPatch({ offer_counter_cap: 51 })).toBe(true);
    expect('error' in validateSettingsPatch({ offer_counter_cap: 2.5 })).toBe(true);
    expect('error' in validateSettingsPatch({ offer_counter_cap: NaN })).toBe(true);
  });
  it('vat_rate takes any fraction from 0 to 1 and nothing outside it', () => {
    for (const ok of [0, 0.05, 0.15, 1]) expect(validateSettingsPatch({ vat_rate: ok })).toEqual({ data: { vat_rate: ok } });
    for (const bad of [-0.01, 1.01, 15, NaN]) expect('error' in validateSettingsPatch({ vat_rate: bad }), String(bad)).toBe(true);
  });

  it('spot_check_rate takes any fraction from 0 to 1 and nothing outside it', () => {
    for (const ok of [0, 0.05, 0.2, 1]) expect(validateSettingsPatch({ spot_check_rate: ok })).toEqual({ data: { spot_check_rate: ok } });
    for (const bad of [-0.01, 1.01, 20, NaN]) expect('error' in validateSettingsPatch({ spot_check_rate: bad }), String(bad)).toBe(true);
  });
  it('reads the spot-check rate from a Decimal column', async () => {
    const decimal = { toString: () => '0.350' }; // what Prisma returns for numeric(4,3)
    const s = await getSystemSettings({ systemConfiguration: { findFirst: async () => ({ offer_counter_cap: 4, spot_check_rate: decimal }) } } as never);
    expect(s).toEqual({ offer_counter_cap: 4, offer_response_hours: 72, spot_check_rate: 0.35, vat_rate: 0.15, free_window_duration_days: 30, premium_slots_per_page: 3, featured_slots_per_city: 4, reveal_daily_limit: 20 });
  });
  it('reveal_daily_limit is a whole number from 1 to 1000', () => {
    for (const ok of [1, 20, 1000]) expect(validateSettingsPatch({ reveal_daily_limit: ok })).toEqual({ data: { reveal_daily_limit: ok } });
    for (const bad of [0, 1001, 2.5, NaN]) expect('error' in validateSettingsPatch({ reveal_daily_limit: bad }), String(bad)).toBe(true);
  });
  it('the Premium and Featured places are whole numbers inside the CHECK constraints (1 to 10, 1 to 20)', () => {
    for (const ok of [1, 3, 10]) expect(validateSettingsPatch({ premium_slots_per_page: ok })).toEqual({ data: { premium_slots_per_page: ok } });
    for (const bad of [0, 11, 2.5, NaN]) expect('error' in validateSettingsPatch({ premium_slots_per_page: bad }), String(bad)).toBe(true);
    for (const ok of [1, 4, 20]) expect(validateSettingsPatch({ featured_slots_per_city: ok })).toEqual({ data: { featured_slots_per_city: ok } });
    for (const bad of [0, 21, 1.5, NaN]) expect('error' in validateSettingsPatch({ featured_slots_per_city: bad }), String(bad)).toBe(true);
  });

  it('offer_response_hours is a whole number of hours from 1 to 720 (a month)', () => {
    for (const ok of [1, 72, 720]) expect(validateSettingsPatch({ offer_response_hours: ok })).toEqual({ data: { offer_response_hours: ok } });
    for (const bad of [0, 721, 1.5, NaN]) expect('error' in validateSettingsPatch({ offer_response_hours: bad }), String(bad)).toBe(true);
  });

  it('free_window_duration_days is a whole number of days from 1 to 365', () => {
    for (const ok of [1, 30, 60, 365]) expect(validateSettingsPatch({ free_window_duration_days: ok })).toEqual({ data: { free_window_duration_days: ok } });
    for (const bad of [0, -1, 366, 30.5, NaN]) expect('error' in validateSettingsPatch({ free_window_duration_days: bad }), String(bad)).toBe(true);
  });
  it('ignores a key that is no longer a setting (the dropped v1 knobs cannot be written back)', () => {
    expect(validateSettingsPatch({ reserve_ttl_hours: 10 } as never)).toEqual({ data: {} });
  });
});
