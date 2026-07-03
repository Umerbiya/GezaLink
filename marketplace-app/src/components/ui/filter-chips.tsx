import { Pressable, ScrollView, Text } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';

export interface ChipOption {
  label: string;
  value: string;
  icon?: IconComponent;
}

export interface FilterChipsProps {
  options: ChipOption[];
  /** Currently selected values (multi-select). */
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
}

/** Horizontally scrolling row of selectable pill filters. */
export function FilterChips({ options, value, onChange, className }: FilterChipsProps) {
  const colors = useThemeColors();
  const toggle = (v: string) => {
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className={className}
      contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
    >
      {options.map((opt) => {
        const selected = value.includes(opt.value);
        const Icon = opt.icon;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => toggle(opt.value)}
            className={cn(
              'h-10 flex-row items-center gap-1.5 rounded-pill border px-4',
              selected ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
            )}
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            {Icon ? (
              <Icon
                size={15}
                color={selected ? colors.white : colors.ink.secondary}
                strokeWidth={2}
              />
            ) : null}
            <Text
              className={cn(
                'text-[13px] font-medium',
                selected ? 'text-white' : 'text-ink-secondary',
              )}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
