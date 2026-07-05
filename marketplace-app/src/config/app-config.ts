/**
 * App-level configuration. In production these come from the backend
 * (`SystemConfiguration` singleton, see project.md §4.7). Hard-coded here until
 * the Supabase data layer is wired in.
 */
export const appConfig = {
  /**
   * Anti-Leakage threshold (ETB). Listings priced at or above this hide direct
   * WhatsApp/Telegram contact and require the lead-capture form. (project.md §2.6.1)
   */
  antiLeakageThresholdEtb: 40000,
  /** SubCity lead response SLA in ms (2 hours). (project.md §2.6.4) */
  leadSlaMs: 2 * 60 * 60 * 1000,
} as const;

/** AsyncStorage keys — device-local, non-authoritative caches and preferences. */
export const storageKeys = {
  deviceId: 'Gezalink_device_id',
  listingsCache: 'Gezalink_listings_cache',
  locale: 'Gezalink_locale',
  theme: 'Gezalink_theme',
  /** First-time onboarding seen flag. Set once the user finishes or skips onboarding. */
  onboardingSeen: 'Gezalink_onboarding_seen',
} as const;
