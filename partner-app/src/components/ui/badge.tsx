import React from 'react';
import { Text, View } from 'react-native';

import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const tones: Record<Tone, string> = {
  neutral: 'bg-card-border/60',
  brand: 'bg-brand-light',
  success: 'bg-success-bg',
  warning: 'bg-warning-bg',
  danger: 'bg-danger-bg',
  info: 'bg-brand-tint',
};
const toneText: Record<Tone, string> = {
  neutral: 'text-ink-secondary',
  brand: 'text-brand-dark',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-brand-dark',
};

export function Badge({
  label,
  tone = 'neutral',
  icon,
  className,
}: {
  label: string;
  tone?: Tone;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <View className={cn('flex-row items-center gap-1 self-start rounded-pill px-2.5 py-1', tones[tone], className)}>
      {icon}
      <Text className={cn('text-[11px] font-semibold', toneText[tone])}>{label}</Text>
    </View>
  );
}
