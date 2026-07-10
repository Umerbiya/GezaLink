import React from 'react';
import { Pressable, ScrollView, Text } from 'react-native';

import { cn } from '@/lib/cn';

export interface SegmentedOption {
  value: string;
  label: string;
}

/** Horizontal scrollable filter pills used across Listings / Deals. */
export function Segmented({
  options,
  value,
  onChange,
  className,
}: {
  options: SegmentedOption[];
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingRight: 12 }}
      className={className}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            onPress={() => onChange(opt.value)}
            className={cn(
              'rounded-pill border px-4 py-2',
              active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
            )}
          >
            <Text className={cn('text-[13px] font-semibold', active ? 'text-white' : 'text-ink-secondary')}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
