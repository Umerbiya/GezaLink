/**
 * How often a saved search may alert (S6.4): the app's copy of `@Gezalink/core-sdk/saved-searches` (S6.3), reduced to what the app reads and
 * writes. The choice lives in the search's `filters` jsonb next to the app's `notify` switch (`alert_frequency`), so no column or endpoint is
 * involved. `core-sdk/src/__fixtures__/saved-search-alerts.json` holds both copies to the same answers (`shared.test.ts` and the core-sdk
 * suite run it). Without the key a row reads as `instant`, which is what every search did before.
 */
export const ALERT_FREQUENCIES = ['instant', 'daily', 'weekly', 'off'] as const;
export type AlertFrequency = (typeof ALERT_FREQUENCIES)[number];

export const DEFAULT_ALERT_FREQUENCY: AlertFrequency = 'instant';

export function isAlertFrequency(value: unknown): value is AlertFrequency {
  return typeof value === 'string' && (ALERT_FREQUENCIES as readonly string[]).includes(value);
}

/** The frequency a stored `filters` value asks for; `notify: false` always reads as `off`. */
export function alertFrequencyOf(filters: unknown): AlertFrequency {
  if (typeof filters !== 'object' || filters === null) return DEFAULT_ALERT_FREQUENCY;
  const f = filters as { notify?: unknown; alert_frequency?: unknown };
  if (f.notify === false) return 'off';
  return isAlertFrequency(f.alert_frequency) ? f.alert_frequency : DEFAULT_ALERT_FREQUENCY;
}

/** `filters` with the choice written in both keys, so the switch and the frequency never disagree. */
export function withAlertFrequency<T extends object>(filters: T, frequency: AlertFrequency): T & { notify: boolean; alert_frequency: AlertFrequency } {
  return { ...filters, notify: frequency !== 'off', alert_frequency: frequency };
}
