import { useFocusEffect, useRouter } from 'expo-router';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Caption, Heading } from '@/components/ui/typography';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { listSlots } from '@/services/schedule';
import type { CalendarSlot, SlotType } from '@/types';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Monday-first offset for the 1st of the month. */
function firstWeekdayOffset(year: number, month: number): number {
  const dow = new Date(year, month, 1).getDay(); // 0=Sun
  return (dow + 6) % 7;
}

export default function Schedule() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const [cursor, setCursor] = useState(() => new Date());
  const [slots, setSlots] = useState<CalendarSlot[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const offset = firstWeekdayOffset(year, month);

  const load = useCallback(async () => {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    const dim = new Date(y, m + 1, 0).getDate();
    const res = await listSlots(iso(new Date(y, m, 1)), iso(new Date(y, m, dim)));
    setSlots(res.data ?? []);
  }, [cursor]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // date(YYYY-MM-DD) → { slotIndex: type }
  const byDay = useMemo(() => {
    const map: Record<string, Record<number, SlotType>> = {};
    for (const s of slots) {
      const key = s.start_at.slice(0, 10);
      map[key] = map[key] ?? {};
      map[key][s.slot_index] = s.slot_type;
    }
    return map;
  }, [slots]);

  const slotColor = (type: SlotType | undefined): string => {
    switch (type) {
      case 'showing_scheduled':
        return colors.slot.scheduled;
      case 'personal_time':
        return colors.slot.personal;
      case 'company_activity':
        return colors.slot.company;
      case 'completed':
        return colors.slot.done;
      default:
        return colors.slot.available; // available = no row
    }
  };

  const cells: (number | null)[] = [
    ...Array(offset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const shift = (delta: number) => setCursor(new Date(year, month + delta, 1));

  return (
    <ScrollView
      className="flex-1 bg-neutral-bg"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 40 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={colors.brand.primary}
        />
      }
    >
      <Heading level="h1" className="px-5 pb-3">
        Schedule
      </Heading>

      {broker?.is_blocked ? (
        <View className="mx-5 mb-3 flex-row gap-2 rounded-field bg-warning-bg p-3">
          <AlertTriangle size={18} color={colors.warning} strokeWidth={2} />
          <Caption className="flex-1 text-warning">
            You are currently restricted from new showing assignments by City Admin. Existing showings are
            unaffected. Contact your SubCity Admin for details.
          </Caption>
        </View>
      ) : null}

      {/* Month nav */}
      <View className="flex-row items-center justify-between px-5 py-2">
        <Pressable onPress={() => shift(-1)} className="h-9 w-9 items-center justify-center rounded-full active:bg-brand-tint">
          <ChevronLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <Heading level="h3">
          {MONTHS[month]} {year}
        </Heading>
        <Pressable onPress={() => shift(1)} className="h-9 w-9 items-center justify-center rounded-full active:bg-brand-tint">
          <ChevronRight size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
      </View>

      {/* Weekday header */}
      <View className="flex-row px-3">
        {WEEKDAYS.map((d) => (
          <View key={d} className="flex-1 items-center py-1.5">
            <Caption className="font-semibold">{d}</Caption>
          </View>
        ))}
      </View>

      {/* Grid */}
      <View className="flex-row flex-wrap px-3">
        {cells.map((day, i) => {
          if (day === null) return <View key={`e${i}`} style={{ width: `${100 / 7}%` }} className="p-1" />;
          const key = iso(new Date(year, month, day));
          const dayMap = byDay[key] ?? {};
          return (
            <Pressable
              key={key}
              onPress={() => router.push({ pathname: '/schedule/[date]', params: { date: key } })}
              style={{ width: `${100 / 7}%` }}
              className="p-1"
            >
              <View className="items-center gap-1 rounded-field border border-card-border bg-card-bg py-1.5 active:bg-brand-tint">
                <Caption className="font-semibold text-ink">{day}</Caption>
                <View className="flex-row gap-0.5">
                  {[1, 2, 3, 4].map((idx) => (
                    <View
                      key={idx}
                      style={{ backgroundColor: slotColor(dayMap[idx]) }}
                      className="h-1.5 w-1.5 rounded-full"
                    />
                  ))}
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>

      {/* Legend */}
      <View className="mx-5 mt-4 flex-row flex-wrap gap-x-4 gap-y-2">
        <Legend color={colors.slot.available} label="Available" />
        <Legend color={colors.slot.scheduled} label="Showing" />
        <Legend color={colors.slot.personal} label="Personal" />
        <Legend color={colors.slot.company} label="Company" />
        <Legend color={colors.slot.done} label="Completed" />
      </View>
    </ScrollView>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <View style={{ backgroundColor: color }} className="h-2.5 w-2.5 rounded-full" />
      <Caption>{label}</Caption>
    </View>
  );
}
