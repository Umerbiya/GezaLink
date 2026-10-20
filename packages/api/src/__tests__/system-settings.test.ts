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
import { GHOST_EXIT_ATTEMPTS, GHOST_EXIT_DAYS } from '../domain/offers';

describe('system settings defaults (P4.5)', () => {
  it('equal the constants that were hard-coded before', () => {
    expect(SYSTEM_SETTING_DEFAULTS).toEqual({
      offer_reminder_hours: 12, // offer-expiry SMS_AFTER_H
      offer_ghost_hours: 48, // offer-expiry GHOST_AFTER_H
      ghost_exit_calls: GHOST_EXIT_ATTEMPTS, // 3
      ghost_exit_days: GHOST_EXIT_DAYS, // 5
      offer_counter_cap: 10, // _apply_offer_response v_max_rounds
      reserve_ttl_hours: 72, // _open_reservation, RESERVE_EXTENSION_MS
      lease_renewal_lead_days: 60, // close_broker_deal_v2 interval '60 days'
      requirement_budget_band_pct: 20, // _find_or_create_requirement 0.8 / 1.2
      variance_tolerance_pct: 2, // P4.4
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
  const row = (over: Record<string, unknown> = {}) => ({ findFirst: vi.fn(async () => ({ offer_ghost_hours: 1, offer_reminder_hours: 1, variance_tolerance_pct: { toString: () => '3.50' }, ...over })) });

  it('falls back to the defaults when there is no row', async () => {
    invalidateSystemSettings();
    expect(await getSystemSettings({ systemConfiguration: { findFirst: async () => null } } as never)).toEqual(SYSTEM_SETTING_DEFAULTS);
  });

  it('reads the newest row, including a Decimal tolerance', async () => {
    const s = await getSystemSettings({ systemConfiguration: row() } as never);
    expect(s.offer_ghost_hours).toBe(1);
    expect(s.variance_tolerance_pct).toBe(3.5);
    expect(s.offer_counter_cap).toBe(10);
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
  it('accepts in-range values', () => {
    expect(validateSettingsPatch({ offer_ghost_hours: 3, variance_tolerance_pct: 0.5 }, { offer_reminder_hours: 1 })).toEqual({
      data: { offer_ghost_hours: 3, variance_tolerance_pct: 0.5 },
    });
  });
  it('rejects out-of-range, fractional-integer and non-numeric values', () => {
    expect('error' in validateSettingsPatch({ offer_counter_cap: 0 }, {})).toBe(true);
    expect('error' in validateSettingsPatch({ offer_counter_cap: 2.5 }, {})).toBe(true);
    expect('error' in validateSettingsPatch({ reserve_ttl_hours: NaN }, {})).toBe(true);
    expect('error' in validateSettingsPatch({ variance_tolerance_pct: 101 }, {})).toBe(true);
  });
  it('keeps the ghost line after the reminder, against the stored value too', () => {
    expect('error' in validateSettingsPatch({ offer_reminder_hours: 60 }, { offer_ghost_hours: 48 })).toBe(true);
    expect('error' in validateSettingsPatch({ offer_ghost_hours: 12 }, { offer_reminder_hours: 12 })).toBe(true);
    expect('error' in validateSettingsPatch({ offer_ghost_hours: 24, offer_reminder_hours: 6 }, {})).toBe(false);
  });
});
