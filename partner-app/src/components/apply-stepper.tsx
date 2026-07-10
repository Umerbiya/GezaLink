import React from 'react';
import { View } from 'react-native';

import { cn } from '@/lib/cn';
import { Caption } from '@/components/ui/typography';

/** "Step X of 3 — <label>" progress indicator for the apply flow. */
export function ApplyStepper({ step, label }: { step: 1 | 2 | 3; label: string }) {
  return (
    <View className="gap-2 pb-1">
      <Caption className="font-semibold uppercase tracking-wider text-brand-primary">
        Step {step} of 3 — {label}
      </Caption>
      <View className="flex-row gap-1.5">
        {[1, 2, 3].map((i) => (
          <View
            key={i}
            className={cn('h-1.5 flex-1 rounded-full', i <= step ? 'bg-brand-primary' : 'bg-card-border')}
          />
        ))}
      </View>
    </View>
  );
}
