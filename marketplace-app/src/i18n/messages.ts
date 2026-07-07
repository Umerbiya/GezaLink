export type Locale = 'en' | 'am';

/**
 * Translation catalog (English + Amharic). This is the foundation for E1 — new keys
 * are added here and consumed via `useTranslation().t(key)`. Rollout is incremental:
 * screens are converted to `t()` one at a time; any missing key falls back to English.
 */
export const messages = {
  en: {
    'tabs.explore': 'Explore',
    'tabs.search': 'Search',
    'tabs.saved': 'Saved',
    'tabs.account': 'Account',
    'tabs.addListing': 'Add Listing',

    'account.title': 'Account',
    'account.language': 'Language',
    'account.appearance': 'Appearance',
    'account.themeAuto': 'Auto',
    'account.themeLight': 'Light',
    'account.themeDark': 'Dark',

    'common.english': 'English',
    'common.amharic': 'አማርኛ',
  },
  am: {
    'tabs.explore': 'አስስ',
    'tabs.search': 'ፍለጋ',
    'tabs.saved': 'የተቀመጡ',
    'tabs.account': 'መለያ',
    'tabs.addListing': 'ዝርዝር ጨምር',

    'account.title': 'መለያ',
    'account.language': 'ቋንቋ',
    'account.appearance': 'ገጽታ',
    'account.themeAuto': 'ራስ-ሰር',
    'account.themeLight': 'ብሩህ',
    'account.themeDark': 'ጨለማ',

    'common.english': 'English',
    'common.amharic': 'አማርኛ',
  },
} as const;

export type MessageKey = keyof (typeof messages)['en'];
