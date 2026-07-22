/**
 * GezaLink Partner translations (pr-broker Part 11 — Language: Amharic / English).
 *
 * `en` is the source of truth and defines the key set; every other locale is a
 * Partial, so a missing key transparently falls back to English (see i18n-provider).
 * Screens opt in incrementally by swapping literals for `t('key')`.
 */
export type Locale = 'en' | 'am';

export const LOCALE_LABEL: Record<Locale, string> = {
  en: 'English',
  am: 'አማርኛ',
};

const en = {
  // Common
  'common.active': 'Active',
  'common.verified': 'Verified',
  'common.underReview': 'Under Review',
  'common.subcity': 'SubCity',

  // Roles / tiers
  'role.subcityAdmin': 'SubCity Admin',
  'tier.standard': 'Standard Broker',
  'tier.verified': 'Verified Broker',
  'tier.premium': 'Premium Broker',
  'tier.broker': 'Broker',

  // Profile screen
  'profile.phone': 'Phone',
  'profile.email': 'Email',
  'profile.memberSince': 'Member Since',
  'profile.documents': 'Documents',
  'profile.nationalId': 'National ID',
  'profile.businessLicense': 'Business License',
  'profile.status': 'Status',
  'profile.brokerStatus': 'Broker Status',
  'profile.restricted': 'Restricted by City Admin',
  'profile.account': 'Account',
  'profile.editProfile': 'Edit Profile',
  'profile.changePassword': 'Change Password',
  'profile.notifications': 'Notifications',
  'profile.notificationPreferences': 'Notification Preferences',
  'profile.appearance': 'Appearance',
  'profile.theme': 'Theme',
  'profile.language': 'Language',
  'profile.logOut': 'Log Out',

  // Theme options
  'theme.system': 'System',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
} as const;

export type TranslationKey = keyof typeof en;

const am: Partial<Record<TranslationKey, string>> = {
  // Common
  'common.active': 'ንቁ',
  'common.verified': 'ተረጋግጧል',
  'common.underReview': 'በግምገማ ላይ',
  'common.subcity': 'ክፍለ ከተማ',

  // Roles / tiers
  'role.subcityAdmin': 'የክፍለ ከተማ አስተዳዳሪ',
  'tier.standard': 'መደበኛ ደላላ',
  'tier.verified': 'የተረጋገጠ ደላላ',
  'tier.premium': 'ፕሪሚየም ደላላ',
  'tier.broker': 'ደላላ',

  // Profile screen
  'profile.phone': 'ስልክ',
  'profile.email': 'ኢሜይል',
  'profile.memberSince': 'አባል ከሆነበት',
  'profile.documents': 'ሰነዶች',
  'profile.nationalId': 'የመታወቂያ ካርድ',
  'profile.businessLicense': 'የንግድ ፍቃድ',
  'profile.status': 'ሁኔታ',
  'profile.brokerStatus': 'የደላላ ሁኔታ',
  'profile.restricted': 'በከተማ አስተዳዳሪ ተገድቧል',
  'profile.account': 'መለያ',
  'profile.editProfile': 'መገለጫ አስተካክል',
  'profile.changePassword': 'የይለፍ ቃል ቀይር',
  'profile.notifications': 'ማሳወቂያዎች',
  'profile.notificationPreferences': 'የማሳወቂያ ምርጫዎች',
  'profile.appearance': 'ገጽታ',
  'profile.theme': 'ገጽታ',
  'profile.language': 'ቋንቋ',
  'profile.logOut': 'ውጣ',

  // Theme options
  'theme.system': 'የስርዓት',
  'theme.light': 'ብርሃን',
  'theme.dark': 'ጨለማ',
};

export const translations: Record<Locale, Partial<Record<TranslationKey, string>>> = {
  en,
  am,
};
