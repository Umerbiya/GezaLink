import React from 'react';
import { View } from 'react-native';

import type { OnboardingSlideConfig } from '@/components/onboarding/onboarding-data';
import { AnimatedDealScene } from '@/components/onboarding/scenes/AnimatedDealScene';
import { AnimatedOfferScene } from '@/components/onboarding/scenes/AnimatedOfferScene';
import { AnimatedPropertyScene } from '@/components/onboarding/scenes/AnimatedPropertyScene';

const SCENES: Record<OnboardingSlideConfig['id'], React.ComponentType<{ active: boolean; size: number }>> = {
  property: AnimatedPropertyScene,
  offers: AnimatedOfferScene,
  deals: AnimatedDealScene,
};

/** Picks and sizes the right hero scene for a slide. Purely decorative —
 * hidden from screen readers so the page's a11y label carries the meaning. */
export function OnboardingIllustration({
  id,
  active,
  size,
}: {
  id: OnboardingSlideConfig['id'];
  active: boolean;
  size: number;
}) {
  const Scene = SCENES[id];
  return (
    <View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Scene active={active} size={size} />
    </View>
  );
}
