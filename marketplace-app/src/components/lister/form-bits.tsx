import { Check, Minus, Plus, Search } from 'lucide-react-native';
import { type ReactNode, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Section wrapper with an icon, a title and a card surface. */
export function Section({ icon, title, hint, children }: { icon?: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <View className="gap-4 rounded-card border border-card-border bg-card-bg p-5">
      <View className="flex-row items-center gap-3">
        {icon ? <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">{icon}</View> : null}
        <View className="flex-1">
          <Body className="text-[15px] font-semibold">{title}</Body>
          {hint ? <Caption className="mt-0.5 text-ink-secondary">{hint}</Caption> : null}
        </View>
      </View>
      <View className="gap-4">{children}</View>
    </View>
  );
}

/** Numeric +/- stepper with an inline icon. */
export function Stepper({ icon, label, value, onChange, min = 0, max = 50 }: { icon: ReactNode; label: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const colors = useThemeColors();
  return (
    <View className="flex-1 rounded-field border border-card-border bg-neutral-bg p-3">
      <View className="mb-2 flex-row items-center gap-2">
        {icon}
        <Caption className="font-medium text-ink-secondary">{label}</Caption>
      </View>
      <View className="flex-row items-center justify-between">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`- ${label}`}
          onPress={() => onChange(Math.max(min, value - 1))}
          className="h-9 w-9 items-center justify-center rounded-full border border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Minus size={16} color={colors.ink.DEFAULT} strokeWidth={2.4} />
        </Pressable>
        <Body className="text-[17px] font-semibold">{value}</Body>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`+ ${label}`}
          onPress={() => onChange(Math.min(max, value + 1))}
          className="h-9 w-9 items-center justify-center rounded-full border border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Plus size={16} color={colors.ink.DEFAULT} strokeWidth={2.4} />
        </Pressable>
      </View>
    </View>
  );
}

/** Compact label above a control. */
export function FieldLabel({ label, required }: { label: string; required?: boolean }) {
  return (
    <Caption className="font-medium text-ink-secondary">
      {label}
      {required ? <Caption className="text-brand-primary"> *</Caption> : null}
    </Caption>
  );
}

/** A line of red text under a field, or nothing. */
export function FieldError({ message }: { message?: string }) {
  return message ? <Caption className="text-danger">{message}</Caption> : null;
}

/** Chip for single and multi selectors. */
export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn('rounded-pill border px-3.5 py-2', active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-neutral-bg')}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Caption className={cn('font-semibold', active ? 'text-white' : 'text-ink-secondary')}>{label}</Caption>
    </Pressable>
  );
}

export interface SheetOption<T extends string> {
  value: T;
  label: string;
  subtitle?: string;
}

/** Bottom-sheet single select, with a search box when there are many options. */
export function OptionSheet<T extends string>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
  searchPlaceholder,
}: {
  visible: boolean;
  title: string;
  options: SheetOption<T>[];
  value: T | undefined;
  onSelect: (v: T) => void;
  onClose: () => void;
  /** Shows a search box that filters on label and subtitle. */
  searchPlaceholder?: string;
}) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.subtitle ?? ''}`.toLowerCase().includes(q));
  }, [options, query]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('common.close')} className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable className="max-h-[80%] rounded-t-card bg-neutral-bg p-4" style={{ paddingBottom: Math.max(insets.bottom, 16) }} onPress={() => {}}>
          <View className="items-center pb-2">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <Heading level="h3" className="mb-3 px-1">{title}</Heading>
          {searchPlaceholder ? (
            <View className="mb-2 flex-row items-center gap-2 rounded-field border border-card-border bg-card-bg px-3">
              <Search size={16} color={colors.ink.muted} strokeWidth={2} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={searchPlaceholder}
                placeholderTextColor={colors.ink.muted}
                autoCorrect={false}
                className="h-11 flex-1 text-[15px] text-ink"
              />
            </View>
          ) : null}
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {shown.map((opt) => {
              const active = opt.value === value;
              return (
                <Pressable
                  key={opt.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    onSelect(opt.value);
                    setQuery('');
                    onClose();
                  }}
                  className="flex-row items-center justify-between rounded-field px-3 py-3.5"
                >
                  <View className="flex-1">
                    <Body className={cn('text-[15px]', active ? 'font-semibold text-brand-dark' : 'text-ink')}>{opt.label}</Body>
                    {opt.subtitle ? <Caption className="text-ink-secondary">{opt.subtitle}</Caption> : null}
                  </View>
                  {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.5} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
