/**
 * The onboarding role choice (S6.4): "I'm looking", "I'm listing", "I'm an agency". The choice does not change what an account can do (a
 * seeker and a lister are one account, and `account_type` is presentation), it only decides the first screen after the person has signed in.
 * Pure; the storage is in `onboarding.ts`.
 */
export const ONBOARDING_INTENTS = ['looking', 'listing', 'agency'] as const;
export type OnboardingIntent = (typeof ONBOARDING_INTENTS)[number];

export const isOnboardingIntent = (value: unknown): value is OnboardingIntent =>
  typeof value === 'string' && (ONBOARDING_INTENTS as readonly string[]).includes(value);

/**
 * Where each choice opens. Looking opens Search; listing opens the new-listing wizard (the phone gate and the posting fee are the wizard's own
 * steps, so nothing is skipped); an agency opens the agency form, whose last step points at the trade licence.
 */
export function firstScreenFor(intent: OnboardingIntent): '/search' | '/my-listings/new' | '/become-agency' {
  switch (intent) {
    case 'looking':
      return '/search';
    case 'listing':
      return '/my-listings/new';
    case 'agency':
      return '/become-agency';
  }
}
