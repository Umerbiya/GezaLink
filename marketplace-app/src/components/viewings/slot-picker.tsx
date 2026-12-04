import { CalendarDays, Plus, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';

import { DayCalendar } from '@/components/offers/day-calendar';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { addDays, formatShortDate, toISODate } from '@/lib/date';
import { TIME_OPTIONS, VIEWING_LIMITS } from '@/lib/viewings';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface PickerRow {
  /** A day on the calendar (a local `Date` at midnight). */
  day: Date | null;
  /** `HH:MM`, an Addis time. */
  time: string | null;
}

export const emptyRow = (): PickerRow => ({ day: null, time: null });

/**
 * One to three times for a viewing (S5.3, spec `engagement.md` §3): a day from the month calendar and a half-hour start from a row of chips,
 * per time, in Addis Ababa time. Each slot is 30 minutes long. The calendar offers today to thirty days ahead; "at least two hours from now"
 * and "no overlap" are the server's rules, checked with the same function before the round trip (`validateViewingSlots`).
 */
export function SlotPicker({ rows, onChange }: { rows: PickerRow[]; onChange: (rows: PickerRow[]) => void }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const maxDate = useMemo(() => addDays(new Date(), VIEWING_LIMITS.maxAheadDays), []);
  const [calendarFor, setCalendarFor] = useState<number | null>(null);
  const set = (i: number, patch: Partial<PickerRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <View className="gap-4">
      <View className="gap-1">
        <Caption className="uppercase tracking-widest text-ink-muted">{t('viewing.picker.legend')}</Caption>
        <Caption className="text-ink-muted">{t('viewing.picker.help', { minutes: VIEWING_LIMITS.slotDefaultMinutes })}</Caption>
      </View>

      {rows.map((row, i) => (
        <View key={i} className="gap-2 rounded-field border border-card-border bg-card-bg p-3">
          <View className="flex-row items-center justify-between">
            <Caption className="font-semibold">{t('viewing.picker.day', { n: i + 1 })}</Caption>
            {rows.length > 1 ? (
              <IconButton
                accessibilityLabel={t('viewing.picker.remove', { n: i + 1 })}
                onPress={() => onChange(rows.filter((_, j) => j !== i))}
                icon={<X size={18} color={colors.ink.secondary} strokeWidth={2} />}
              />
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setCalendarFor(i)}
            className="h-12 flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4"
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <Body className={cn('text-[15px]', row.day ? 'text-ink' : 'text-ink-muted')}>
              {row.day ? formatShortDate(toISODate(row.day)) : t('viewing.picker.pickDate')}
            </Body>
            <CalendarDays size={18} color={colors.ink.muted} strokeWidth={2} />
          </Pressable>
          <Caption className="text-ink-muted">{t('viewing.picker.time')}</Caption>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {TIME_OPTIONS.map((o) => {
              const selected = row.time === o;
              return (
                <Pressable
                  key={o}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => set(i, { time: o })}
                  className={cn('h-10 min-w-[64px] items-center justify-center rounded-pill border px-3', selected ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-neutral-bg')}
                >
                  <Body className={cn('text-[14px]', selected ? 'font-semibold text-white' : 'text-ink')}>{o}</Body>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ))}

      {rows.length < VIEWING_LIMITS.maxSlots ? (
        <Button label={t('viewing.picker.add')} variant="secondary" leftIcon={<Plus size={18} color={colors.brand.dark} strokeWidth={2} />} onPress={() => onChange([...rows, emptyRow()])} />
      ) : null}

      <Modal visible={calendarFor !== null} transparent animationType="fade" onRequestClose={() => setCalendarFor(null)}>
        <Pressable className="flex-1 justify-center bg-black/50 px-6" onPress={() => setCalendarFor(null)}>
          <Pressable className="gap-3 rounded-card bg-neutral-bg p-4" onPress={() => {}}>
            <View className="flex-row items-center justify-between">
              <Heading level="h3">{t('viewing.picker.calendarTitle')}</Heading>
              <IconButton
                accessibilityLabel={t('viewing.composer.close')}
                onPress={() => setCalendarFor(null)}
                icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
              />
            </View>
            <DayCalendar
              selected={calendarFor !== null ? (rows[calendarFor]?.day ?? null) : null}
              maxDate={maxDate}
              onSelect={(d) => {
                if (calendarFor !== null) set(calendarFor, { day: d });
                setCalendarFor(null);
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
