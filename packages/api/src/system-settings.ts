/**
 * Typed, cached read of the operating settings in `system_configuration` (P4.5, audit F4).
 *
 * These are the constants that used to be buried in code: offer reminder and ghost timing,
 * the counter-offer cap, the hard-reserve window, the lease renewal lead, the auto-requirement
 * budget band and the paper-vs-closing variance tolerance. SQL reads the same row through
 * `_cfg(key)`; the two sides default to the same values, and `system-settings.test.ts` pins
 * them to what was hard-coded before.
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
  offer_reminder_hours: number;
  offer_ghost_hours: number;
  ghost_exit_calls: number;
  ghost_exit_days: number;
  offer_counter_cap: number;
  reserve_ttl_hours: number;
  lease_renewal_lead_days: number;
  requirement_budget_band_pct: number;
  /** Percent, e.g. 2 = 2 %. */
  variance_tolerance_pct: number;
}

export const SYSTEM_SETTING_KEYS = [
  'offer_reminder_hours',
  'offer_ghost_hours',
  'ghost_exit_calls',
  'ghost_exit_days',
  'offer_counter_cap',
  'reserve_ttl_hours',
  'lease_renewal_lead_days',
  'requirement_budget_band_pct',
  'variance_tolerance_pct',
] as const satisfies ReadonlyArray<keyof SystemSettings>;

/** What the code hard-coded before P4.5. Also the fallback when no row exists. */
export const SYSTEM_SETTING_DEFAULTS: Readonly<SystemSettings> = Object.freeze({
  offer_reminder_hours: 12,
  offer_ghost_hours: 48,
  ghost_exit_calls: 3,
  ghost_exit_days: 5,
  offer_counter_cap: 10,
  reserve_ttl_hours: 72,
  lease_renewal_lead_days: 60,
  requirement_budget_band_pct: 20,
  variance_tolerance_pct: 2,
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
  offer_reminder_hours: { min: 1, max: 720, integer: true, label: 'Offer reminder (hours)' },
  offer_ghost_hours: { min: 2, max: 720, integer: true, label: 'Offer ghost after (hours)' },
  ghost_exit_calls: { min: 1, max: 20, integer: true, label: 'Calls that end a ghost offer' },
  ghost_exit_days: { min: 1, max: 60, integer: true, label: 'Days in ghost that end an offer' },
  offer_counter_cap: { min: 1, max: 50, integer: true, label: 'Counter-offer rounds' },
  reserve_ttl_hours: { min: 1, max: 720, integer: true, label: 'Reserve window (hours)' },
  lease_renewal_lead_days: { min: 1, max: 365, integer: true, label: 'Lease renewal lead (days)' },
  requirement_budget_band_pct: { min: 1, max: 90, integer: true, label: 'Requirement budget band (%)' },
  variance_tolerance_pct: { min: 0, max: 100, integer: false, label: 'Agreed-amount variance tolerance (%)' },
};

/** Validates a partial update against the bounds and the one cross-field rule (ghost > reminder). */
export function validateSettingsPatch(
  patch: Partial<SystemSettings>,
  current: Partial<Record<keyof SystemSettings, unknown>>,
): { data: Partial<SystemSettings> } | { error: string } {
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
  const reminder = out.offer_reminder_hours ?? Number(String(current.offer_reminder_hours ?? SYSTEM_SETTING_DEFAULTS.offer_reminder_hours));
  const ghost = out.offer_ghost_hours ?? Number(String(current.offer_ghost_hours ?? SYSTEM_SETTING_DEFAULTS.offer_ghost_hours));
  if (ghost <= reminder) {
    return { error: 'The ghost threshold must be later than the reminder (offer ghost hours > offer reminder hours).' };
  }
  return { data: out };
}
