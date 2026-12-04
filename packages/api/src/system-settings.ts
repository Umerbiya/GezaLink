/**
 * Typed, cached read of the operating settings in `system_configuration` (P4.5, audit F4).
 *
 * Operating constants that live in the table rather than in code. Since S2.3 only the counter-offer
 * cap is left (S4.1 added `vat_rate`, S4.3 `free_window_duration_days`, S4.5 `premium_slots_per_page` and `featured_slots_per_city`, S5.2 `offer_response_hours`, S5.4 `reveal_daily_limit`; `billing_enforce` is a boolean and is read through `_cfg` / `isBillingEnforced`, not here): the v1 brokerage knobs (offer ghosting, reserve window, lease lead, budget band, variance
 * tolerance) went with their workflow, S3.2 added `spot_check_rate`, and the other v2 keys arrive with their stages. SQL reads the same row
 * through `_cfg(key)`; the two sides default to the same value.
 *
 * Deliberately NOT a `'use server'` module (it exports a constant and a sync helper) and it
 * imports no Next code, so crons running under `apps/api` can use it.
 *
 * The table is append-only: the current row is the newest. A 60 s in-process cache keeps the
 * hourly crons and the hot verify path from querying it per call; `invalidateSystemSettings()`
 * is called by `updateSystemConfig` so an edit is visible to this process at once (other
 * processes see it within the cache window).
 */
import { prisma } from '@Gezalink/database';

export interface SystemSettings {
  /** How many times EACH side may counter one offer (S5.2, spec engagement §2; default 3). */
  offer_counter_cap: number;
  /** Hours an open offer waits for the other side's move before the `offer-expiry` cron expires it (S5.2; default 72). */
  offer_response_hours: number;
  /** The share (0..1) of auto-published listings sampled into the moderators' spot-check queue (spec listing-lifecycle §2). */
  spot_check_rate: number;
  /** The VAT rate as a fraction (0.15 = 15 %), which a quote extracts from a VAT-inclusive price (S4.1, decision Q2). */
  vat_rate: number;
  /** How many days the slot lasts that a listing is handed while `billing_enforce` is off (spec monetization §3, S4.3). */
  free_window_duration_days: number;
  /** How many Premium listings the strip at the top of a search carries (S4.5, spec monetization §4). */
  premium_slots_per_page: number;
  /** How many Featured listings a city's carousel shows at a time; the city's inventory is three times this (S4.5). */
  featured_slots_per_city: number;
  /** How many DISTINCT listings one member may reveal the phone number of in 24 hours (S5.4, spec engagement §4; default 20). */
  reveal_daily_limit: number;
}

export const SYSTEM_SETTING_KEYS = ['offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'vat_rate', 'free_window_duration_days', 'premium_slots_per_page', 'featured_slots_per_city', 'reveal_daily_limit'] as const satisfies ReadonlyArray<keyof SystemSettings>;

/** The code default, and the fallback when no row exists. Mirrors SQL `_cfg('offer_counter_cap')`. */
export const SYSTEM_SETTING_DEFAULTS: Readonly<SystemSettings> = Object.freeze({
  offer_counter_cap: 3,
  offer_response_hours: 72,
  spot_check_rate: 0.2,
  vat_rate: 0.15,
  free_window_duration_days: 30,
  premium_slots_per_page: 3,
  featured_slots_per_city: 4,
  reveal_daily_limit: 20,
});

const TTL_MS = 60_000;
let cached: { at: number; value: SystemSettings } | null = null;

export function invalidateSystemSettings(): void {
  cached = null;
}

/** Anything with the config table: the global client or a transaction client. */
type ConfigReader = Pick<typeof prisma, 'systemConfiguration'>;

/**
 * `db` is for callers already inside a transaction; it is read through (and not cached) so a
 * test or a transaction sees exactly what it passed. Without it the cached global read is used.
 */
export async function getSystemSettings(db?: ConfigReader, now: number = Date.now()): Promise<SystemSettings> {
  if (!db && cached && now - cached.at < TTL_MS) return cached.value;
  const row = await (db ?? prisma).systemConfiguration.findFirst({ orderBy: { created_at: 'desc' } });
  const value: SystemSettings = { ...SYSTEM_SETTING_DEFAULTS };
  if (row) {
    for (const key of SYSTEM_SETTING_KEYS) {
      const raw = (row as Record<string, unknown>)[key];
      if (raw !== null && raw !== undefined) value[key] = Number(raw.toString());
    }
  }
  if (!db) cached = { at: now, value };
  return value;
}

/** Inclusive bounds, mirroring the `ck_sysconfig_*` CHECK constraints. */
export const SYSTEM_SETTING_BOUNDS: Readonly<Record<keyof SystemSettings, { min: number; max: number; integer: boolean; label: string }>> = {
  offer_counter_cap: { min: 1, max: 50, integer: true, label: 'Counter-offers per side' },
  offer_response_hours: { min: 1, max: 720, integer: true, label: 'Offer response time (hours)' },
  spot_check_rate: { min: 0, max: 1, integer: false, label: 'Spot-check rate' },
  vat_rate: { min: 0, max: 1, integer: false, label: 'VAT rate' },
  free_window_duration_days: { min: 1, max: 365, integer: true, label: 'Free-window listing duration (days)' },
  premium_slots_per_page: { min: 1, max: 10, integer: true, label: 'Premium places per search page' },
  featured_slots_per_city: { min: 1, max: 20, integer: true, label: 'Featured places per city' },
  reveal_daily_limit: { min: 1, max: 1000, integer: true, label: 'Phone reveals per member per day' },
};

/** Validates a partial update against the bounds. */
export function validateSettingsPatch(
  patch: Partial<SystemSettings>,
  _current?: Partial<Record<keyof SystemSettings, unknown>>,
): { data: Partial<SystemSettings> } | { error: string } {
  void _current;
  const out: Partial<SystemSettings> = {};
  for (const key of SYSTEM_SETTING_KEYS) {
    const v = patch[key];
    if (v === undefined) continue;
    const b = SYSTEM_SETTING_BOUNDS[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || (b.integer && !Number.isInteger(v)) || v < b.min || v > b.max) {
      return { error: `${b.label} must be ${b.integer ? 'a whole number' : 'a number'} between ${b.min} and ${b.max}.` };
    }
    out[key] = v;
  }
  return { data: out };
}
