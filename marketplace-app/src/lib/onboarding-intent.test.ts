import { describe, expect, it } from '@jest/globals';

import { isKnownRoute } from '@/lib/deep-link';
import { firstScreenFor, isOnboardingIntent, ONBOARDING_INTENTS } from '@/lib/onboarding-intent';

describe('onboarding intent', () => {
  it('has the three choices in the order they are drawn', () => {
    expect([...ONBOARDING_INTENTS]).toEqual(['looking', 'listing', 'agency']);
  });

  it('opens a screen of the app for each choice', () => {
    expect(firstScreenFor('looking')).toBe('/search');
    expect(firstScreenFor('listing')).toBe('/my-listings/new');
    expect(firstScreenFor('agency')).toBe('/become-agency');
    for (const intent of ONBOARDING_INTENTS) expect([intent, isKnownRoute(firstScreenFor(intent))]).toEqual([intent, true]);
  });

  it('reads only a stored value it knows', () => {
    expect(isOnboardingIntent('listing')).toBe(true);
    for (const bad of ['', 'Looking', 'broker', null, undefined, 3]) expect([bad, isOnboardingIntent(bad)]).toEqual([bad, false]);
  });
});
