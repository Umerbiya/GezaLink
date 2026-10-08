import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OnboardingPrimaryButton, OnboardingSkipButton } from '@/components/onboarding/OnboardingCTA';
import { OnboardingPagination } from '@/components/onboarding/OnboardingPagination';
import { OnboardingSlide } from '@/components/onboarding/OnboardingSlide';
import { ONBOARDING_SLIDES } from '@/components/onboarding/onboarding-data';
import { Screen } from '@/components/ui/screen';
import { storageKeys } from '@/config/app-config';
import { useT } from '@/providers/i18n-provider';

const SLIDE_COUNT = ONBOARDING_SLIDES.length;

/**
 * Broker onboarding: PROPERTY → OFFER → DEAL. A horizontal swipeable pager
 * (not a plain state carousel) with scroll-driven parallax transitions,
 * animated hero scenes per page, and a fractional pill pagination.
 */
export default function Onboarding() {
  const router = useRouter();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const [index, setIndex] = useState(0);
  const scrollRef = useRef<Animated.ScrollView>(null);
  const scrollX = useSharedValue(0);
  const isLast = index === SLIDE_COUNT - 1;

  // Illustration occupies roughly the upper 45-55% of the screen, capped so
  // it doesn't overwhelm large tablets.
  const illustrationSize = Math.round(Math.min(width - 64, height * 0.46, 340));

  const scrollHandler = useAnimatedScrollHandler((event) => {
    scrollX.value = event.contentOffset.x;
  });

  // Page-unit progress (0, 1, 2, ...) — pagination interpolates against this
  // rather than raw pixel offsets.
  const pageProgress = useDerivedValue(() => (width > 0 ? scrollX.value / width : 0));

  useAnimatedReaction(
    () => (width > 0 ? Math.round(scrollX.value / width) : 0),
    (current, previous) => {
      if (current !== previous && current >= 0 && current < SLIDE_COUNT) {
        runOnJS(setIndex)(current);
      }
    },
    [width],
  );

  const goToIndex = useCallback(
    (i: number) => {
      scrollRef.current?.scrollTo({ x: i * width, y: 0, animated: true });
    },
    [width],
  );

  const finish = useCallback(async () => {
    await AsyncStorage.setItem(storageKeys.onboardingSeen, 'true');
    router.replace('/(auth)/login');
  }, [router]);

  const handleNext = useCallback(() => {
    if (isLast) {
      void finish();
    } else {
      goToIndex(index + 1);
    }
  }, [isLast, index, goToIndex, finish]);

  return (
    <Screen edges="top">
      <View style={styles.skipRow}>
        {!isLast ? <OnboardingSkipButton label={t('onboarding.skip')} onPress={() => void finish()} /> : <View />}
      </View>

      <Animated.ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        bounces={false}
      >
        {ONBOARDING_SLIDES.map((slide, i) => (
          <OnboardingSlide
            key={slide.id}
            slide={slide}
            index={i}
            count={SLIDE_COUNT}
            active={i === index}
            scrollX={scrollX}
            pageWidth={width}
            illustrationSize={illustrationSize}
          />
        ))}
      </Animated.ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 20) }]}>
        <OnboardingPagination count={SLIDE_COUNT} progress={pageProgress} />
        <OnboardingPrimaryButton
          label={isLast ? t('onboarding.getStarted') : t('onboarding.next')}
          onPress={handleNext}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  skipRow: {
    minHeight: 44,
    paddingHorizontal: 20,
    paddingTop: 4,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  footer: {
    paddingHorizontal: 24,
    paddingTop: 8,
    gap: 20,
  },
});
