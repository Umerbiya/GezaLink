import { Check, ChevronDown } from 'lucide-react-native';
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/providers/theme-provider';
import { Caption, Heading } from './typography';

export interface SelectOption {
  value: string;
  label: string;
}

/** Bottom-sheet style single select for form fields. */
export function Select({
  label,
  required,
  placeholder = 'Select',
  value,
  options,
  onChange,
  error,
}: {
  label?: string;
  required?: boolean;
  placeholder?: string;
  value: string | null;
  options: SelectOption[];
  onChange: (v: string) => void;
  error?: string;
}) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const safeOptions = options || [];
  const selected = safeOptions.find((o) => o.value === value);

  return (
    <View className="gap-1.5">
      {label ? (
        <Caption className="font-medium text-ink-secondary">
          {label}
          {required ? <Caption className="text-brand-primary"> *</Caption> : null}
        </Caption>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        className={cn(
          'flex-row items-center justify-between rounded-field border bg-card-bg px-4 py-3',
          error ? 'border-danger' : 'border-card-border',
        )}
      >
        <Text className={cn('text-[15px]', selected ? 'text-ink' : 'text-ink-muted')}>
          {selected?.label ?? placeholder}
        </Text>
        <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
      </Pressable>
      {error ? <Caption className="text-danger">{error}</Caption> : null}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable className="flex-1 justify-end bg-black/40" onPress={() => setOpen(false)}>
          <Pressable className="max-h-[70%] rounded-t-card bg-neutral-bg p-4" style={{ paddingBottom: Math.max(insets.bottom, 16) }} onPress={() => {}}>
            <View className="items-center pb-2">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <Heading level="h3" className="mb-3 px-1">
              {label ?? 'Select'}
            </Heading>
            <ScrollView>
              {safeOptions.map((opt) => {
                const active = opt.value === value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    onPress={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className="flex-row items-center justify-between rounded-field px-3 py-3.5 active:bg-brand-tint"
                  >
                    <Text className={cn('text-[15px]', active ? 'font-semibold text-brand-dark' : 'text-ink')}>
                      {opt.label}
                    </Text>
                    {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.5} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
