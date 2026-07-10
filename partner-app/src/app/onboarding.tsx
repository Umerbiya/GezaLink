import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { BadgeCheck, CalendarDays, Handshake, TrendingUp } from 'lucide-react-native';
import React, { useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { storageKeys } from '@/config/app-config';
import { useThemeColors } from '@/providers/theme-provider';

const SLIDES = [
  {
    icon: Handshake,
    title: 'Your Professional Property Partner',
    body: 'Manage listings, close deals, and grow your real estate business — all in one place.',
  },
  {
    icon: TrendingUp,
    title: 'From Listing to Commission — Streamlined',
    body: 'Publish and manage listings, schedule and conduct showings, and track your commissions in real time.',
  },
  {
    icon: BadgeCheck,
    title: 'For Verified GezaLink Brokers',
    body: 'This app is for approved GezaLink broker partners. Already a broker? Log in. Not yet? Apply and get verified to join the network.',
  },
];

export default function Onboarding() {
  const router = useRouter();
  const colors = useThemeColors();
  const [index, setIndex] = useState(0);
  const slide = SLIDES[index];
  const Icon = slide.icon;
  const last = index === SLIDES.length - 1;

  const finish = async () => {
    await AsyncStorage.setItem(storageKeys.onboardingSeen, 'true');
    router.replace('/(auth)/login');
  };

  return (
    <Screen className="px-6">
      <View className="flex-1 items-center justify-center gap-8">
        <View className="h-24 w-24 items-center justify-center rounded-[28px] bg-brand-tint">
          <Icon size={44} color={colors.brand.primary} strokeWidth={1.75} />
        </View>
        <View className="items-center gap-3">
          <Caption className="font-semibold uppercase tracking-[2px] text-brand-primary">
            GezaLink Partner
          </Caption>
          <Heading level="h1" className="text-center">
            {slide.title}
          </Heading>
          <Body muted className="text-center text-[15px] leading-6">
            {slide.body}
          </Body>
        </View>
        {last ? (
          <View className="mt-2 flex-row items-center gap-2 rounded-pill bg-brand-tint px-4 py-2">
            <CalendarDays size={14} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="text-brand-dark">Premium brokers also manage their showing schedule</Caption>
          </View>
        ) : null}
      </View>

      <View className="gap-5 pb-10">
        <View className="flex-row justify-center gap-2">
          {SLIDES.map((_, i) => (
            <View
              key={i}
              className={cn('h-2 rounded-full', i === index ? 'w-6 bg-brand-primary' : 'w-2 bg-card-border')}
            />
          ))}
        </View>
        <View className="flex-row gap-3">
          {index > 0 ? (
            <Button label="Back" variant="secondary" className="flex-1" onPress={() => setIndex((i) => i - 1)} />
          ) : null}
          <Button
            label={last ? 'Get Started' : 'Next'}
            className="flex-1"
            onPress={() => (last ? finish() : setIndex((i) => i + 1))}
          />
        </View>
      </View>
    </Screen>
  );
}
