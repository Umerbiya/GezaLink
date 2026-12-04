import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * A dependency-free month calendar that picks ONE day (the move-in date of a rent offer). Days before today and after `maxDate` are disabled
 * (the server accepts today up to a year ahead). Selecting a day does not dismiss the calendar: the caller does.
 */
export function DayCalendar({ selected, maxDate, onSelect }: { selected: Date | null; maxDate: Date; onSelect: (d: Date) => void }) {
  const colors = useThemeColors();
  const today = useMemo(() => startOfDay(new Date()), []);
  const [view, setView] = useState(() => new Date((selected ?? today).getFullYear(), (selected ?? today).getMonth(), 1));

  const year = view.getFullYear();
  const month = view.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();
  const atFirstMonth = year === today.getFullYear() && month === today.getMonth();
  const atLastMonth = year === maxDate.getFullYear() && month === maxDate.getMonth();

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

  return (
    <View className="gap-2 rounded-field border border-card-border bg-card-bg p-3">
      <View className="flex-row items-center justify-between">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          disabled={atFirstMonth}
          onPress={() => setView(new Date(year, month - 1, 1))}
          hitSlop={8}
          className={cn('h-8 w-8 items-center justify-center rounded-full', atFirstMonth && 'opacity-30')}
        >
          <ChevronLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <Body className="font-semibold">
          {MONTH_NAMES[month]} {year}
        </Body>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          disabled={atLastMonth}
          onPress={() => setView(new Date(year, month + 1, 1))}
          hitSlop={8}
          className={cn('h-8 w-8 items-center justify-center rounded-full', atLastMonth && 'opacity-30')}
        >
          <ChevronRight size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
      </View>

      <View className="flex-row">
        {WEEKDAY_LABELS.map((w) => (
          <View key={w} className="items-center" style={{ width: `${100 / 7}%` }}>
            <Caption className="text-ink-muted">{w}</Caption>
          </View>
        ))}
      </View>

      <View className="flex-row flex-wrap">
        {cells.map((d, i) => {
          if (d == null) return <View key={`b${i}`} className="h-9" style={{ width: `${100 / 7}%` }} />;
          const date = new Date(year, month, d);
          const disabled = date < today || date > maxDate;
          const isSelected = !!selected && sameDay(date, selected);
          return (
            <Pressable
              key={`d${d}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected, disabled }}
              disabled={disabled}
              onPress={() => onSelect(date)}
              className="h-9 items-center justify-center"
              style={{ width: `${100 / 7}%` }}
            >
              <View className={cn('h-8 w-8 items-center justify-center rounded-full', isSelected && 'bg-brand-primary')}>
                <Body className={cn('text-[13px]', isSelected ? 'font-semibold text-white' : disabled ? 'text-ink-muted opacity-40' : 'text-ink')}>{d}</Body>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
