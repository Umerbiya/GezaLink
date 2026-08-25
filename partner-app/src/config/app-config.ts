/**
 * App-level configuration for GezaLink Partner (broker app).
 */
export const appConfig = {
  /** Support / call-center number brokers can reach for escalations. */
  callCenterPhone: '+251960010010',
  /** Support email shown on the About screen. */
  supportEmail: 'support@gezalink.com',
  /** Support website shown on the About screen. */
  supportWebsite: 'https://gezalink.com',
  /** Fixed daily showing slots (pr-broker §9.1). start/end are 24h "HH:mm". */
  daySlots: [
    { index: 1, start: '06:00', end: '09:00' },
    { index: 2, start: '09:00', end: '12:00' },
    { index: 3, start: '14:00', end: '17:00' },
    { index: 4, start: '17:00', end: '20:00' },
  ] as const,
} as const;

/** AsyncStorage keys — device-local, non-authoritative caches and preferences. */
export const storageKeys = {
  deviceId: 'gzp_device_id',
  onboardingSeen: 'gzp_onboarding_seen',
  theme: 'gzp_theme',
  locale: 'gzp_locale',
  navCollapsed: 'gzp_nav_collapsed',
} as const;
