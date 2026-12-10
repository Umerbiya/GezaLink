import { LinearGradient } from 'expo-linear-gradient';
import { ArrowRight, Building2, Home, Search } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HouseScene, KeysScene, RoomScene } from '@/components/onboarding/scenes';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { ONBOARDING_INTENTS, type OnboardingIntent } from '@/lib/onboarding-intent';
import type { IconComponent } from '@/types/icon';
import type { MessageKey } from '@/i18n/messages';
import { useOnboarding } from '@/providers/onboarding-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

interface Slide {
  key: string;
  Scene: () => React.ReactElement;
  eyebrowKey: MessageKey;
  titleKey: MessageKey;
  subtitleKey: MessageKey;
}

const SLIDES: Slide[] = [
  {
    key: 'home',
    Scene: HouseScene,
    eyebrowKey: 'onboarding.slide1.eyebrow',
    titleKey: 'onboarding.slide1.title',
    subtitleKey: 'onboarding.slide1.subtitle',
  },
  {
    key: 'tour',
    Scene: RoomScene,
    eyebrowKey: 'onboarding.slide2.eyebrow',
    titleKey: 'onboarding.slide2.title',
    subtitleKey: 'onboarding.slide2.subtitle',
  },
  {
    key: 'keys',
    Scene: KeysScene,
    eyebrowKey: 'onboarding.slide3.eyebrow',
    titleKey: 'onboarding.slide3.title',
    subtitleKey: 'onboarding.slide3.subtitle',
  },
];

const INTENT_ICONS: Record<OnboardingIntent, IconComponent> = { looking: Search, listing: Home, agency: Building2 };

/**
 * First-time user onboarding — a 3-step paged carousel of faux-3D scenes, then the role choice (S6.4).
 *
 * Routing is owned by the root layout via `Stack.Protected`: this screen is only
 * reachable while `hasSeenOnboarding` is false. Finishing or skipping calls
 * `complete()`, which persists the flag and flips the guard, auto-redirecting to
 * the app (`(tabs)`). We never navigate by href here, so there's nothing to undo.
 */
export default function OnboardingScreen() {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { complete } = useOnboarding();
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<'slides' | 'role'>('slides');
  const [intent, setIntent] = useState<OnboardingIntent | null>(null);

  const isLast = index === SLIDES.length - 1;

  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== index) setIndex(next);
  };

  const goNext = () => {
    if (isLast) {
      setStep('role');
      return;
    }
    scrollRef.current?.scrollTo({ x: (index + 1) * width, animated: true });
  };

  const skip = () => {
    setStep('role');
  };

  if (step === 'role') {
    return (
      <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
        <View className="h-11 flex-row items-center justify-between px-5">
          <Pressable accessibilityRole="button" onPress={() => setStep('slides')} hitSlop={12}>
            <Body className="font-semibold text-ink-secondary">{t('onboarding.role.back')}</Body>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void complete(null)} hitSlop={12}>
            <Body className="font-semibold text-ink-secondary">{t('common.skip')}</Body>
          </Pressable>
        </View>
        <View className="flex-1 justify-center gap-3 px-6">
          <Caption className="text-center font-bold tracking-[2px] text-brand-primary">{t('onboarding.role.eyebrow')}</Caption>
          <Heading level="h1" className="text-center">
            {t('onboarding.role.title')}
          </Heading>
          <Body muted className="mb-3 text-center">
            {t('onboarding.role.subtitle')}
          </Body>
          <View accessibilityRole="radiogroup" className="gap-3">
            {ONBOARDING_INTENTS.map((key) => {
              const Icon = INTENT_ICONS[key];
              const on = intent === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => setIntent(key)}
                  className={cn('flex-row items-center gap-4 rounded-card border p-4', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
                >
                  <View className={cn('h-12 w-12 items-center justify-center rounded-full', on ? 'bg-brand-primary' : 'bg-brand-light')}>
                    <Icon size={22} color={on ? colors.white : colors.brand.primary} strokeWidth={2.2} />
                  </View>
                  <View className="flex-1">
                    <Body className="text-[16px] font-semibold">{t(`onboarding.role.${key}.title`)}</Body>
                    <Caption>{t(`onboarding.role.${key}.body`)}</Caption>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View className="px-8 pb-2 pt-4">
          <Button
            label={t('onboarding.role.continue')}
            size="lg"
            fullWidth
            disabled={intent === null}
            onPress={() => void complete(intent)}
            rightIcon={<ArrowRight size={20} color={colors.white} strokeWidth={2.4} />}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      {/* Stage glow behind the scenes for a premium, spotlit feel. */}
      <LinearGradient
        colors={[colors.brand.light, colors.neutral.bg]}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '58%' }}
        pointerEvents="none"
      />

      {/* Skip — always available except on the last slide (which shows Get Started). */}
      <View className="h-11 flex-row items-center justify-end px-5">
        {!isLast && (
          <Pressable
            accessibilityRole="button"
            onPress={skip}
            hitSlop={12}
            style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
          >
            <Body className="font-semibold text-ink-secondary">{t('common.skip')}</Body>
          </Pressable>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        className="flex-1"
      >
        {SLIDES.map(({ key, Scene, eyebrowKey, titleKey, subtitleKey }) => (
          <View key={key} style={{ width }} className="flex-1 items-center px-8">
            <View className="flex-1 justify-center">
              <Scene />
            </View>
            <View className="pb-4">
              <Caption className="mb-2 text-center font-bold tracking-[2px] text-brand-primary">
                {t(eyebrowKey)}
              </Caption>
              <Heading level="h1" className="text-center">
                {t(titleKey)}
              </Heading>
              <Body muted className="mt-3 text-center">
                {t(subtitleKey)}
              </Body>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Progress dots. */}
      <View className="flex-row items-center justify-center gap-2 py-5">
        {SLIDES.map((s, i) => (
          <View
            key={s.key}
            className={i === index ? 'h-2 w-6 rounded-full bg-brand-primary' : 'h-2 w-2 rounded-full bg-card-border'}
          />
        ))}
      </View>

      <View className="px-8 pb-2">
        <Button
          label={isLast ? t('onboarding.role.continue') : t('common.next')}
          size="lg"
          fullWidth
          onPress={goNext}
          rightIcon={<ArrowRight size={20} color={colors.white} strokeWidth={2.4} />}
        />
      </View>
    </SafeAreaView>
  );
}
