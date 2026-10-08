import type { TranslationKey } from '@/i18n/translations';

export interface OnboardingSlideConfig {
  id: 'property' | 'offers' | 'deals';
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
}

/** The onboarding's central narrative: PROPERTY → OFFER → DEAL. */
export const ONBOARDING_SLIDES: OnboardingSlideConfig[] = [
  { id: 'property', titleKey: 'onboarding.page1.title', descriptionKey: 'onboarding.page1.description' },
  { id: 'offers', titleKey: 'onboarding.page2.title', descriptionKey: 'onboarding.page2.description' },
  { id: 'deals', titleKey: 'onboarding.page3.title', descriptionKey: 'onboarding.page3.description' },
];
