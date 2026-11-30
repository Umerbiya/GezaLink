/**
 * Public-site constants that are neither translated nor staff-editable.
 *
 * Phone, WhatsApp and Telegram numbers are NOT here: they live in `system_configuration`
 * (staff-editable, no deploy) and are read through `getContactChannels()`.
 */

/**
 * The support mailbox shown on the contact page, the privacy page, the footer and in the
 * Organization JSON-LD. One constant so the pages cannot drift apart again (audit C-25).
 *
 * TODO(owner): confirm this mailbox receives mail. The canonical site origin is `gezalink.et`
 * (`lib/seo.ts`), while this has always been `.com` (phase-0-findings §4).
 */
export const SUPPORT_EMAIL = 'support@gezalink.com';

/** The product name in running text (the copyright line). The coloured wordmark is `BrandWordmark`. */
export const BRAND_NAME = 'Gezalink';

/** A phone-number format hint for inputs: an example shape, not prose, so it is not translated. */
export const PHONE_PLACEHOLDER = '09XXXXXXXX';

export type SocialKey = 'telegram' | 'facebook' | 'instagram';

/**
 * Social profile URLs. `null` hides the icon: the handles that used to be hard-coded in the
 * footer (t.me/gezalink, facebook.com/gezalink, instagram.com/gezalink) were guesses that nobody
 * has confirmed exist (audit C-36). Fill in only URLs that have been verified.
 */
export const SOCIAL_LINKS: Record<SocialKey, string | null> = {
  telegram: null,
  facebook: null,
  instagram: null,
};

/**
 * Mobile app store listings. `null` hides the badge; the footer shows "Get the app" only when at
 * least one is set. Replace with the real store URLs when the apps are published.
 */
export const APP_STORE_LINKS: { googlePlay: string | null; appStore: string | null } = {
  googlePlay: null,
  appStore: null,
};
