import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { AlertTriangle, CalendarClock, ChevronLeft, ChevronRight, Lock } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMenu } from '@/components/nav/menu-provider';
import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { cn } from '@/lib/cn';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { listSlots } from '@/services/schedule';
import { publicUrl } from '@/services/storage';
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

type DayState = 'past' | 'today' | 'future';

export default function Schedule() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const { open: openMenu } = useMenu();

  const avatarUrl = publicUrl(broker?.avatar_url);
  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const [cursor, setCursor] = useState(() => new Date());
  const [slots, setSlots] = useState<CalendarSlot[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const todayKey = iso(new Date());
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

  // Month roll-up shown under the calendar.
  const summary = useMemo(() => {
    let showings = 0;
    let completed = 0;
    let blocks = 0;
    for (const s of slots) {
      if (s.slot_type === 'showing_scheduled') showings += 1;
      else if (s.slot_type === 'completed') completed += 1;
      else if (s.slot_type === 'personal_time' || s.slot_type === 'company_activity') blocks += 1;
    }
    return { showings, completed, blocks };
  }, [slots]);

  // Weeks of 7 cells (null = padding day from an adjacent month).
  const weeks = useMemo(() => {
    const cells: (number | null)[] = [
      ...Array(offset).fill(null),
      ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
    ];
    while (cells.length % 7 !== 0) cells.push(null);
    const out: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [offset, daysInMonth]);

  const shift = (delta: number) => setCursor(new Date(year, month + delta, 1));
  const goToday = () => setCursor(new Date());

  const contextLabel = broker?.role === 'subcity_admin' ? 'SubCity Admin' : 'Premium Broker';

  return (
    <ScrollView
      className="flex-1 bg-neutral-bg"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: tabBarHeight }}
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
      {/* Title */}
      <View className="flex-row items-start justify-between px-5 pb-4">
        <View className="flex-1">
          <Heading level="h1">Schedule</Heading>
          <Caption className="mt-0.5">
            {contextLabel}
            {broker?.subcity_name ? ` · ${broker.subcity_name} SubCity` : ''}
          </Caption>
        </View>
        <Pressable
          accessibilityLabel="Open menu"
          onPress={openMenu}
          className="h-11 w-11 items-center justify-center overflow-hidden rounded-full"
        >
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={{ width: 44, height: 44 }} contentFit="cover" />
          ) : (
            <View className="h-11 w-11 items-center justify-center rounded-full bg-nav-accent">
              <Text className="text-[15px] font-bold text-white">{initials}</Text>
            </View>
          )}
        </Pressable>
      </View>

      {broker?.is_blocked ? (
        <View className="mx-5 mb-3 flex-row gap-2.5 rounded-field bg-warning-bg p-3.5">
          <AlertTriangle size={18} color={colors.warning} strokeWidth={2} />
          <Caption className="flex-1 leading-5 text-warning">
            You are currently restricted from new showing assignments by City Admin. Existing showings are
            unaffected. Contact your {broker?.role === 'subcity_admin' ? 'City Admin' : 'SubCity Admin'} for details.
          </Caption>
        </View>
      ) : null}

      {/* Calendar card */}
      <View className="mx-4 rounded-card border border-card-border bg-card-bg p-3">
        {/* Month nav */}
        <View className="flex-row items-center justify-between px-1 py-1">
          <Pressable
            accessibilityLabel="Previous month"
            hitSlop={8}
            onPress={() => shift(-1)}
            className="h-10 w-10 items-center justify-center rounded-full active:bg-brand-tint"
          >
            <ChevronLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
          </Pressable>
          <Pressable onPress={goToday} hitSlop={8} className="items-center px-4 py-1 active:opacity-70">
            <Heading level="h3">
              {MONTHS[month]} {year}
            </Heading>
            <Caption className="mt-0.5 font-semibold text-brand-dark">Jump to today</Caption>
          </Pressable>
          <Pressable
            accessibilityLabel="Next month"
            hitSlop={8}
            onPress={() => shift(1)}
            className="h-10 w-10 items-center justify-center rounded-full active:bg-brand-tint"
          >
            <ChevronRight size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
          </Pressable>
        </View>

        {/* Weekday header */}
        <View className="mt-1 flex-row">
          {WEEKDAYS.map((d) => (
            <View key={d} className="flex-1 items-center py-2">
              <Caption className="text-[11px] font-bold uppercase tracking-wider">{d}</Caption>
            </View>
          ))}
        </View>

        {/* Grid — one flex row per week for reliable, gap-free hit targets. */}
        <View className="gap-1.5">
          {weeks.map((week, wi) => (
            <View key={wi} className="flex-row gap-1.5">
              {week.map((day, di) => {
                if (day === null) return <View key={`e${wi}-${di}`} className="flex-1 aspect-square" />;
                const key = iso(new Date(year, month, day));
                const state: DayState = key === todayKey ? 'today' : key < todayKey ? 'past' : 'future';
                return (
                  <DayCell
                    key={key}
                    day={day}
                    state={state}
                    dayMap={byDay[key] ?? {}}
                    onPress={() => router.push(`/schedule/${key}`)}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {/* Month summary */}
      <View className="mx-4 mt-3 flex-row gap-3">
        <SummaryTile icon={<CalendarClock size={16} color={colors.slot.scheduled} strokeWidth={2} />} value={summary.showings} label="Upcoming" />
        <SummaryTile value={summary.completed} label="Completed" dot={colors.slot.done} />
        <SummaryTile value={summary.blocks} label="Blocked" dot={colors.slot.personal} />
      </View>

      {/* Legend */}
      <View className="mx-5 mt-5 flex-row flex-wrap gap-x-4 gap-y-2.5">
        <Legend color={colors.slot.available} label="Available" />
        <Legend color={colors.slot.scheduled} label="Showing" />
        <Legend color={colors.slot.personal} label="Personal" />
        <Legend color={colors.slot.company} label="Company" />
        <Legend color={colors.slot.done} label="Completed" />
      </View>

      <View className="mx-5 mt-5 flex-row items-center gap-1.5">
        <Lock size={12} color={colors.ink.muted} strokeWidth={2} />
        <Caption>Past days are view-only, except unstarted showings which can still be rescheduled.</Caption>
      </View>
    </ScrollView>
  );
}

function DayCell({
  day,
  state,
  dayMap,
  onPress,
}: {
  day: number;
  state: DayState;
  dayMap: Record<number, SlotType>;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  const isToday = state === 'today';
  const isPast = state === 'past';

  return (
    <Pressable
      onPress={onPress}
      hitSlop={2}
      android_ripple={{ color: colors.brand.light, borderless: false }}
      className="flex-1 aspect-square active:opacity-70"
    >
      <View
        className={cn(
          'flex-1 items-center justify-center gap-1.5 rounded-field border',
          isToday
            ? 'border-2 border-brand-primary bg-brand-tint'
            : 'border-card-border bg-card-bg',
          isPast && 'opacity-40',
        )}
      >
        <Body className={cn('text-[15px] font-bold', isToday ? 'text-brand-dark' : 'text-ink')}>{day}</Body>
        <View className="flex-row gap-1">
          {[1, 2, 3, 4].map((idx) => {
            const type = dayMap[idx];
            const booked = !!type && type !== 'available';
            return (
              <View
                key={idx}
                style={booked ? { backgroundColor: dotColor(colors, type) } : undefined}
                className={cn('h-1.5 w-1.5 rounded-full', !booked && 'bg-slot-available/25')}
              />
            );
          })}
        </View>
      </View>
    </Pressable>
  );
}

function dotColor(colors: ReturnType<typeof useThemeColors>, type: SlotType): string {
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
      return colors.slot.available;
  }
}

function SummaryTile({ icon, dot, value, label }: { icon?: React.ReactNode; dot?: string; value: number; label: string }) {
  return (
    <View className="flex-1 gap-1 rounded-field border border-card-border bg-card-bg p-3">
      <View className="flex-row items-center gap-1.5">
        {icon ?? (dot ? <View style={{ backgroundColor: dot }} className="h-2.5 w-2.5 rounded-full" /> : null)}
        <Heading level="h2">{value}</Heading>
      </View>
      <Caption className="font-medium">{label}</Caption>
    </View>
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
