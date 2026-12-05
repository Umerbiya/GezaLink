/**
 * How often a saved search may alert (S6.3, spec `engagement.md` §5 "saved_search_alerts").
 *
 * The table has no column for it: like the app's `notify` switch, the choice is folded into the `filters` jsonb (`alert_frequency`),
 * so nothing in the schema, the contracts or the installed builds changes. The cron `notify-saved-searches` runs every hour at :30; it
 * asks `isAlertDue` per search, so "instant" means the next hourly run and a person who chose "daily" gets one alert a day, not 24.
 *
 * Pure and dependency free. A value that is not one of the four names, or a row written before this existed, reads as `instant`, which
 * is what every search did before: nobody loses an alert by upgrading. `notify: false` (the app's switch) always reads as `off`.
 */

export const ALERT_FREQUENCIES = ['instant', 'daily', 'weekly', 'off'] as const;
export type AlertFrequency = (typeof ALERT_FREQUENCIES)[number];

export const DEFAULT_ALERT_FREQUENCY: AlertFrequency = 'instant';

/** The two keys this module owns inside a saved search's `filters`. */
export interface SavedSearchAlertFields {
  notify?: boolean;
  alert_frequency?: AlertFrequency;
}

const HOUR_MS = 3_600_000;

/**
 * The shortest gap between two alerts. An hour is taken off a day and a week so that the cron's own jitter (it runs at :30, an alert is
 * stamped a few seconds into the run) cannot push a daily alert to 25 hours.
 */
const MIN_GAP_MS: Record<Exclude<AlertFrequency, 'off'>, number> = {
  instant: 0,
  daily: 23 * HOUR_MS,
  weekly: (7 * 24 - 1) * HOUR_MS,
};

export function isAlertFrequency(value: unknown): value is AlertFrequency {
  return typeof value === 'string' && (ALERT_FREQUENCIES as readonly string[]).includes(value);
}

/** The frequency a stored `filters` value asks for. */
export function alertFrequencyOf(filters: unknown): AlertFrequency {
  if (typeof filters !== 'object' || filters === null) return DEFAULT_ALERT_FREQUENCY;
  const f = filters as SavedSearchAlertFields;
  if (f.notify === false) return 'off';
  return isAlertFrequency(f.alert_frequency) ? f.alert_frequency : DEFAULT_ALERT_FREQUENCY;
}

/** `filters` with the choice written in both keys, so the app's `notify` switch and this one never disagree. */
export function withAlertFrequency<T extends object>(filters: T, frequency: AlertFrequency): T & Required<SavedSearchAlertFields> {
  return { ...filters, notify: frequency !== 'off', alert_frequency: frequency };
}

/** `since` is the last alert, or the day the search was saved. */
export function isAlertDue(frequency: AlertFrequency, since: Date, now: Date): boolean {
  if (frequency === 'off') return false;
  return now.getTime() - since.getTime() >= MIN_GAP_MS[frequency];
}
