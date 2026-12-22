import { Pressable, ScrollView, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';

export interface FilterTabBarItem<K extends string> {
  key: K;
  label: string;
  count: number;
}

export interface FilterTabBarProps<K extends string> {
  items: FilterTabBarItem<K>[];
  activeKey: K;
  onChange: (key: K) => void;
}

/**
 * Horizontally-scrolling status filter bar shared by top-level list screens
 * (My Listings, Appointments) so their "nav bar" stays pixel-for-pixel in sync.
 * Renders inside the caller's `bg-card-bg` header panel.
 */
export function FilterTabBar<K extends string>({ items, activeKey, onChange }: FilterTabBarProps<K>) {
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}
      >
        {items.map((item) => {
          const active = item.key === activeKey;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(item.key)}
              className={cn(
                'flex-row items-center gap-1.5 rounded-pill border px-3.5 py-2',
                // `shadow-*` sets CSS variables, which NativeWind must see on the FIRST render: a tab that gains a shadow only once
                // it is pressed is "upgraded" mid-life and its element tree changes shape. Every tab therefore carries a shadow class.
                active ? 'border-brand-primary bg-brand-primary shadow-sm' : 'border-card-border bg-neutral-bg shadow-none',
              )}
              style={({ pressed }) => (pressed ? { opacity: 0.75 } : undefined)}
            >
              <Caption className={cn('text-[13px] font-semibold', active ? 'text-white' : 'text-ink-secondary')}>
                {item.label}
              </Caption>
              {item.count > 0 ? (
                <View
                  className={cn(
                    'min-w-[18px] items-center rounded-pill px-1.5 py-px',
                    active ? 'bg-white/25' : 'bg-card-border',
                  )}
                >
                  <Caption className={cn('text-[11px] font-bold', active ? 'text-white' : 'text-ink-secondary')}>
                    {item.count}
                  </Caption>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
