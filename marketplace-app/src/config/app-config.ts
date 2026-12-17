/**
 * App-level configuration. In production these come from the backend
 * (`SystemConfiguration` singleton, see project.md §4.7). Hard-coded here until
 * the Supabase data layer is wired in.
 */
export const appConfig = {
  /**
   */
  antiLeakageThresholdEtb: 40000,
  leadSlaMs: 2 * 60 * 60 * 1000,
  /**
   * Managed-marketplace call center number. High-value listings (>= the
   * anti-leakage threshold) hide direct contact and expose only a single
   * "Call GezaLink" button that dials this number. (pr.md Stage 1–2)
   * The server RPC returns the authoritative number from SystemConfiguration;
   * this is the offline fallback.
   */
  callCenterPhone: '+251960010010',
  /** Call center WhatsApp number (E.164). Used for reschedule / support deep links. */
  callCenterWhatsApp: '+251960010010',
  /** Call center Telegram username (without the leading @). */
  callCenterTelegram: 'gezalink',
  /** Support contact shown on the About screen. */
  supportEmail: 'support@gezalink.com',
  /**
   * The portal's origin: every "open this on the web" link (Help centre, Terms, Privacy, agency pages, pricing) is built from it.
   * `EXPO_PUBLIC_WEB_BASE_URL` sets it per build (staging builds open staging pages); the default is the site's own domain.
   * It was `https://gezalink.com`, which does not serve the portal, so every one of those links was dead (dec-13 R5.3 F6).
   */
  supportWebsite: (process.env.EXPO_PUBLIC_WEB_BASE_URL ?? '').trim().replace(/\/+$/, '') || 'https://gezalink.et',
} as const;

/** AsyncStorage keys — device-local, non-authoritative caches and preferences. */
export const storageKeys = {
  deviceId: 'Gezalink_device_id',
  listingsCache: 'Gezalink_listings_cache',
  locale: 'Gezalink_locale',
  theme: 'Gezalink_theme',
  /** First-time onboarding seen flag. Set once the user finishes or skips onboarding. */
  onboardingSeen: 'Gezalink_onboarding_seen',
  /** The role chosen at the end of onboarding, kept until the first screen after sign-in has been opened (S6.4). */
  onboardingIntent: 'Gezalink_onboarding_intent',
  /** Last good `GET /v1/config` response, so flags are known offline and before the first fetch lands. */
  remoteConfig: 'Gezalink_remote_config',
} as const;
