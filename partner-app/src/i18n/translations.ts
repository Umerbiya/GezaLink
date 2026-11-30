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
  'profile.navigation': 'Navigation',
  'profile.offers': 'Offers',
  'profile.account': 'Account',
  'profile.editProfile': 'Edit Profile',
  'profile.changePassword': 'Change Password',
  'profile.notifications': 'Notifications',
  'profile.notificationPreferences': 'Notification Preferences',
  'profile.appearance': 'Appearance',
  'profile.theme': 'Theme',
  'profile.language': 'Language',
  'profile.pageTitle': 'Profile',
  'profile.tapToChangePhoto': 'Tap to change photo',
  'profile.about': 'About',
  'profile.aboutGezalink': 'About GezaLink',
  'profile.privacyPolicy': 'Privacy Policy',
  'profile.termsConditions': 'Terms and Conditions',
  'profile.logOut': 'Log Out',
  'profile.signOutConfirmTitle': 'Sign out',
  'profile.signOutConfirmBody': 'Are you sure you want to sign out?',

  // Common
  'common.cancel': 'Cancel',
  'common.goBack': 'Go back',

  // Theme options
  'theme.system': 'System',
  'theme.light': 'Light',
  'theme.dark': 'Dark',

  // About screen
  'about.title': 'About GezaLink',
  'about.linkError': 'Unable to open link',
  'about.linkErrorBody': 'Please try again later.',
  'about.version': 'Version {version}',
  'about.mission': 'Our mission',
  'about.missionBody':
    "GezaLink gives brokers and agents one place to manage listings, deals, and showings for verified property owners across Ethiopia's SubCity network — helping you close faster with a managed, commission-protected pipeline.",
  'about.getInTouch': 'Get in touch',
  'about.callSupport': 'Call GezaLink support',
  'about.emailSupport': 'Email support',
  'about.website': 'Website',
  'about.legal': 'Legal',
  'about.readOur': 'Read our',
  'about.footer': "Built for Ethiopia's broker network.",

  // Legal screen
  'legal.privacyTitle': 'Privacy Policy',
  'legal.termsTitle': 'Terms & Conditions',
  'legal.lastUpdated': 'Last updated: July 2026 · Questions? Contact support in the About section.',
  'legal.languageNote':
    'This document is available in English only. Contact support if you need help understanding it in Amharic.',

  // Bottom tab bar
  'tabs.dashboard': 'Dashboard',
  'tabs.dashboardA11y': 'Dashboard tab',
  'tabs.listings': 'Listings',
  'tabs.listingsA11y': 'Listings tab',
  'tabs.deals': 'Deals',
  'tabs.dealsA11y': 'Deals tab',
  'tabs.schedule': 'Schedule',
  'tabs.scheduleA11y': 'Schedule tab',
  'tabs.offers': 'Offers',
  'tabs.offersA11y': 'Offers tab',
  'tabs.account': 'Account',
  'tabs.accountA11y': 'Account tab',

  // Onboarding (broker onboarding — Property → Offer → Deal)
  'onboarding.page1.title': 'Put Your Properties to Work',
  'onboarding.page1.description':
    'Showcase your properties, keep availability updated, and reach customers through GezaLink.',
  'onboarding.page2.title': 'Turn Interest Into Action',
  'onboarding.page2.description': 'Receive customer offers, respond quickly, and keep every opportunity moving.',
  'onboarding.page3.title': 'Grow Your Property Business',
  'onboarding.page3.description': 'Manage your opportunities, close more deals, and build your business with GezaLink.',
  'onboarding.skip': 'Skip',
  'onboarding.next': 'Next',
  'onboarding.getStarted': 'Get Started',
  'onboarding.pageA11y': 'Page {current} of {total}: {title}',
  'onboarding.badge.forRent': 'For Rent',
  'onboarding.badge.available': 'Available',
  'onboarding.badge.newOffer': 'New Offer',
  'onboarding.badge.inProgress': 'In Progress',
  'onboarding.badge.viewing': 'Viewing',
  'onboarding.badge.dealClosed': 'Deal Closed',
  'onboarding.badge.growth': 'Growth',

  // Sunset notice (v2 plan S1.2)
  'sunset.title': 'GezaLink Partner has moved',
  'sunset.body':
    'Manage your listings in the GezaLink app. Sign in with the same phone number or email and password you use here.',
  'sunset.openStore': 'Get the GezaLink app',
  'sunset.openWebsite': 'Open gezalink.com',
  'sunset.help': 'Need help? Contact {email}',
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
  'profile.navigation': 'አሰሳ',
  'profile.offers': 'ቅናሾች',
  'profile.account': 'መለያ',
  'profile.editProfile': 'መገለጫ አስተካክል',
  'profile.changePassword': 'የይለፍ ቃል ቀይር',
  'profile.notifications': 'ማሳወቂያዎች',
  'profile.notificationPreferences': 'የማሳወቂያ ምርጫዎች',
  'profile.appearance': 'ገጽታ',
  'profile.theme': 'ገጽታ',
  'profile.language': 'ቋንቋ',
  'profile.pageTitle': 'መገለጫ',
  'profile.tapToChangePhoto': 'ፎቶ ለመቀየር ይንኩ',
  'profile.about': 'ስለ',
  'profile.aboutGezalink': 'ስለ GezaLink',
  'profile.privacyPolicy': 'የግላዊነት ፖሊሲ',
  'profile.termsConditions': 'ውሎች እና ሁኔታዎች',
  'profile.logOut': 'ውጣ',
  'profile.signOutConfirmTitle': 'ውጣ',
  'profile.signOutConfirmBody': 'መውጣት እንደሚፈልጉ እርግጠኛ ነዎት?',

  // Common
  'common.cancel': 'ይቅር',
  'common.goBack': 'ተመለስ',

  // Theme options
  'theme.system': 'የስርዓት',
  'theme.light': 'ብርሃን',
  'theme.dark': 'ጨለማ',

  // About screen
  'about.title': 'ስለ GezaLink',
  'about.linkError': 'አገናኝ መክፈት አልተቻለም',
  'about.linkErrorBody': 'እባክዎ ቆይተው እንደገና ይሞክሩ።',
  'about.version': 'ስሪት {version}',
  'about.mission': 'ተልእኳችን',
  'about.missionBody':
    'GezaLink ደላሎች እና ወኪሎች ለተረጋገጡ የንብረት ባለቤቶች ዝርዝሮችን፣ ስምምነቶችን እና ቀጠሮዎችን በአንድ ቦታ እንዲያስተዳድሩ ያስችላቸዋል — በኢትዮጵያ ክፍለ ከተማ አውታረመረብ ውስጥ በተደራጀ፣ ኮሚሽን-የተጠበቀ ሂደት በፍጥነት ስምምነት እንዲዘጉ ይረዳዎታል።',
  'about.getInTouch': 'ያግኙን',
  'about.callSupport': 'ወደ GezaLink ድጋፍ ይደውሉ',
  'about.emailSupport': 'በኢሜይል ድጋፍ ያግኙ',
  'about.website': 'ድህረ ገጽ',
  'about.legal': 'ህጋዊ',
  'about.readOur': 'ያንብቡ',
  'about.footer': 'ለኢትዮጵያ የደላላ አውታረመረብ የተዘጋጀ።',

  // Legal screen
  'legal.privacyTitle': 'የግላዊነት ፖሊሲ',
  'legal.termsTitle': 'ውሎች እና ሁኔታዎች',
  'legal.lastUpdated': 'መጨረሻ የተዘመነው፡ ሐምሌ 2026 · ጥያቄ አለዎት? በስለ ክፍሉ ውስጥ ድጋፍን ያግኙ።',
  'legal.languageNote': 'ይህ ሰነድ በእንግሊዝኛ ብቻ ይገኛል። በአማርኛ ለመረዳት እርዳታ ከፈለጉ ድጋፍን ያግኙ።',

  // Bottom tab bar
  'tabs.dashboard': 'ዳሽቦርድ',
  'tabs.listings': 'ዝርዝሮች',
  'tabs.deals': 'ስምምነቶች',
  'tabs.schedule': 'መርሃ ግብር',
  'tabs.offers': 'ቅናሾች',
  'tabs.account': 'መለያ',

  // Onboarding (broker onboarding — Property → Offer → Deal)
  'onboarding.page1.title': 'ንብረቶችዎን ወደ ዕድል ይቀይሩ',
  'onboarding.page1.description': 'ንብረቶችዎን ያሳዩ፣ አቅርቦታቸውን ያዘምኑ እና በGezaLink በኩል ደንበኞችን ያግኙ።',
  'onboarding.page2.title': 'ፍላጎትን ወደ ተግባር ይቀይሩ',
  'onboarding.page2.description': 'የንብረት ፍላጎቶችን ይቀበሉ፣ በፍጥነት ምላሽ ይስጡ እና እያንዳንዱን ዕድል ወደፊት ያራምዱ።',
  'onboarding.page3.title': 'የንብረት ንግድዎን ያሳድጉ',
  'onboarding.page3.description': 'ዕድሎችዎን ያስተዳድሩ፣ ተጨማሪ ሽያጮችን ይዝጉ እና ከGezaLink ጋር ንግድዎን ያሳድጉ።',
  'onboarding.skip': 'ዝለል',
  'onboarding.next': 'ቀጣይ',
  'onboarding.getStarted': 'ጀምር',
  'onboarding.pageA11y': 'ገጽ {current} ከ{total}፡ {title}',
  'onboarding.badge.forRent': 'ለኪራይ',
  'onboarding.badge.available': 'ይገኛል',
  'onboarding.badge.newOffer': 'አዲስ ጥያቄ',
  'onboarding.badge.inProgress': 'በሂደት ላይ',
  'onboarding.badge.viewing': 'ጉብኝት',
  'onboarding.badge.dealClosed': 'ስምምነት ተዘግቷል',
  'onboarding.badge.growth': 'እድገት',

  // Sunset notice (v2 plan S1.2)
  'sunset.title': 'GezaLink Partner ተዛውሯል',
  'sunset.body': 'ዝርዝሮችዎን በGezaLink መተግበሪያ ያስተዳድሩ። እዚህ የሚጠቀሙትን ተመሳሳይ ስልክ ቁጥር ወይም ኢሜይል እና የይለፍ ቃል ይጠቀሙ።',
  'sunset.openStore': 'የGezaLink መተግበሪያን ያግኙ',
  'sunset.openWebsite': 'gezalink.com ን ይክፈቱ',
  'sunset.help': 'እርዳታ ይፈልጋሉ? {email} ን ያግኙ',
};

export const translations: Record<Locale, Partial<Record<TranslationKey, string>>> = {
  en,
  am,
};
