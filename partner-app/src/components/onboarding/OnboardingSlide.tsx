import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { OnboardingIllustration } from '@/components/onboarding/OnboardingIllustration';
import type { OnboardingSlideConfig } from '@/components/onboarding/onboarding-data';
import { Body, Heading } from '@/components/ui/typography';
import { useT } from '@/providers/i18n-provider';

interface OnboardingSlideProps {
  slide: OnboardingSlideConfig;
  index: number;
  count: number;
  active: boolean;
  scrollX: SharedValue<number>;
  pageWidth: number;
  illustrationSize: number;
}

/** One onboarding page: hero scene + title/description, with a coordinated
 * parallax transition (not a plain fade) as it enters/leaves center. */
export function OnboardingSlide({
  slide,
  index,
  count,
  active,
  scrollX,
  pageWidth,
  illustrationSize,
}: OnboardingSlideProps) {
  const t = useT();

  const illustrationStyle = useAnimatedStyle(() => {
    const distance = pageWidth > 0 ? scrollX.value / pageWidth - index : 0;
    return {
      transform: [
        { translateX: interpolate(distance, [-1, 0, 1], [illustrationSize * 0.16, 0, -illustrationSize * 0.16], Extrapolation.CLAMP) },
        { scale: interpolate(distance, [-1, 0, 1], [0.9, 1, 0.9], Extrapolation.CLAMP) },
      ],
    };
  });

  const textStyle = useAnimatedStyle(() => {
    const distance = pageWidth > 0 ? scrollX.value / pageWidth - index : 0;
    return {
      opacity: interpolate(distance, [-1, 0, 1], [0, 1, 0], Extrapolation.CLAMP),
      transform: [{ translateY: interpolate(distance, [-1, 0, 1], [14, 0, 14], Extrapolation.CLAMP) }],
    };
  });

  return (
    <View style={[styles.page, { width: pageWidth }]}>
      <View style={styles.illustrationWrap}>
        <Animated.View style={illustrationStyle}>
          <OnboardingIllustration id={slide.id} active={active} size={illustrationSize} />
        </Animated.View>
      </View>

      <Animated.View
        style={[styles.textWrap, textStyle]}
        accessible
        accessibilityLabel={t('onboarding.pageA11y', { current: index + 1, total: count, title: t(slide.titleKey) })}
      >
        <Heading level="h1" className="text-center">
          {t(slide.titleKey)}
        </Heading>
        <Body muted className="text-center text-[15px] leading-6">
          {t(slide.descriptionKey)}
        </Body>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    paddingHorizontal: 24,
  },
  illustrationWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    alignItems: 'center',
    gap: 12,
    paddingBottom: 40,
  },
});
