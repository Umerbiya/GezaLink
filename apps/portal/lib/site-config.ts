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
 * Confirmed by the owner on 2026-12-18 (dec-13 R5.6): `.et`, the site's own domain. It had been
 * `.com` since phase 0 (phase-0-findings §4).
 */
export const SUPPORT_EMAIL = 'support@gezalink.et';

/** The product name in running text (the copyright line). The coloured wordmark is `BrandWordmark`. */
export const BRAND_NAME = 'Gezalink';

/** A phone-number format hint for inputs: an example shape, not prose, so it is not translated. */
export const PHONE_PLACEHOLDER = '09XXXXXXXX';

export type SocialKey = 'telegram' | 'facebook' | 'instagram' | 'tiktok' | 'x';

/**
 * Social profile URLs. `null` hides the icon. Confirmed by the owner on 2026-12-19 (dec-13 R6.5,
 * DEC-6); they replace the guessed handles the footer used to hard-code (audit C-36).
 */
export const SOCIAL_LINKS: Record<SocialKey, string | null> = {
  telegram: 'https://t.me/gezalink',
  facebook: 'https://web.facebook.com/profile.php?id=61597894764841',
  instagram: 'https://www.instagram.com/gezalink/',
  tiktok: 'https://www.tiktok.com/@gezalink',
  x: 'https://x.com/gezalink',
};

/**
 * Mobile app store listings. `null` hides the badge; the footer shows "Get the app" only when at
 * least one is set. The apps are not published yet (owner, 2026-12-19): paste each store URL here
 * when its listing goes live and the footer and the list-property band pick it up on the next
 * deploy. A placeholder URL would show a dead badge, so keep `null` until the real link exists.
 */
export const APP_STORE_LINKS: { googlePlay: string | null; appStore: string | null } = {
  googlePlay: null,
  appStore: null,
};
