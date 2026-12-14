/**
 * `admin` — public surface. Re-export only what other modules may call.
 */

export { listCities, listSubCities } from './service';
export type { CityRow, SubCityRow } from './queries';
export {
  evaluateFlags,
  flagActorFor,
  isBillingEnforced,
  isEnabled,
  matchesAudience,
  resetFlagCache,
  FLAG_CACHE_TTL_MS,
} from './flags';
export type { FlagActor } from './flags';
export { getAdminDashboard } from './dashboard';
export type { AdminDashboard, ModerationTiles, MonetizationTiles, PaymentTiles, PlatformTiles } from './dashboard';
export { getFlagHistory, listFlagsAdmin, setFlag } from './flag-admin';
export type { FlagAdminRow, FlagAudienceValue, FlagHistoryRow } from './flag-admin';
export { getSettings, getSettingsHistory, saveSettings } from './settings';
export type { SaveSettingsInput, SaveSettingsResult, SettingsVersion, SettingsView } from './settings';
export { FUNNEL_DAYS, MODERATION_SLA_HOURS, PAYMENT_SLA_HOURS, VERIFICATION_SLA_HOURS } from './rules';
export { listParkedJobs, moveParkedJobs, OUTBOX_HANDLED_KINDS } from './outbox';
export type { OutboxAction, ParkedJob, ParkedJobs } from './outbox';
