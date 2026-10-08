import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  Briefcase,
  CalendarOff,
  CheckCircle2,
  Clock,
  Coffee,
  Lock,
  MessageCircle,
  Phone,
  PlayCircle,
  Plus,
  RefreshCw,
} from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { OUTCOME_LABEL, SLOT_LABEL } from '@/lib/labels';
import { whatsappUrl } from '@/lib/phone';
import { isShowingFinished, toShowingState } from '@/lib/showing-state';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { blockSlot, listSlots, notifyOverdueShowings, rescheduleShowing, unblockSlot } from '@/services/schedule';
import type { CalendarSlot, SlotType } from '@/types';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dotColor(colors: ReturnType<typeof useThemeColors>, type: SlotType): string {
  return {
    available: colors.slot.available,
    showing_scheduled: colors.slot.scheduled,
    personal_time: colors.slot.personal,
    company_activity: colors.slot.company,
    completed: colors.slot.done,
  }[type];
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Diff in whole days from today (negative = past). */
function dayDiff(date: string): number {
  const target = startOfDay(new Date(`${date}T00:00:00`));
  return Math.round((target - startOfDay(new Date())) / 86_400_000);
}

function relativeLabel(diff: number): string {
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return diff > 0 ? `In ${diff} days` : `${Math.abs(diff)} days ago`;
}

export default function DailyDetail() {
  const { date } = useLocalSearchParams<{ date: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const [rows, setRows] = useState<CalendarSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [reschedule, setReschedule] = useState<CalendarSlot | null>(null);

  const diff = useMemo(() => dayDiff(date), [date]);
  const readOnly = diff < 0; // past days are view-only
  const isToday = diff === 0;

  // On today, a slot whose window has already elapsed is locked too — you can't
  // block/unblock/reschedule a time that is over (the slot currently in progress
  // and later slots stay editable).
  const slotEndPassed = useCallback(
    (endHHmm: string): boolean => {
      if (!isToday) return false;
      const [h, m] = endHHmm.split(':').map(Number);
      const end = new Date();
      end.setHours(h, m, 0, 0);
      return Date.now() >= end.getTime();
    },
    [isToday],
  );

  const load = useCallback(async () => {
    const res = await listSlots(date, date);
    const data = res.data ?? [];
    setRows(data);
    setLoading(false);
    // If this is today and there is at least one overdue unstarted showing,
    // fan-out notifications to city admins and call center (deduped server-side).
    if (isToday) {
      const hasOverdue = data.some((s) => {
        if (s.slot_type !== 'showing_scheduled') return false;
        const st = toShowingState(s.showing_status_v2, s.showing_status);
        if (isShowingFinished(st) || st === 'in_progress') return false;
        const [h] = (s.end_at?.slice(11, 16) ?? '').split(':').map(Number);
        if (isNaN(h)) return false;
        const end = new Date(s.end_at);
        return Date.now() >= end.getTime();
      });
      if (hasOverdue) void notifyOverdueShowings();
    }
  }, [date, isToday]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Merge the 4 fixed slots with any rows; empty = available.
  const slots = useMemo(() => {
    return appConfig.daySlots.map((cfg) => {
      const row = rows.find((r) => r.slot_index === cfg.index);
      return {
        cfg,
        slot: row ?? ({ id: null, slot_index: cfg.index, slot_type: 'available' as SlotType } as CalendarSlot),
      };
    });
  }, [rows]);

  const d = new Date(`${date}T00:00:00`);
  const title = `${WEEKDAYS_SHORT[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;

  const doBlock = async (idx: number, type: 'personal_time' | 'company_activity') => {
    const res = await blockSlot(date, idx, type);
    if (res.error) Alert.alert('Could not block', res.error);
    else void load();
  };
  const doUnblock = async (slotId: string) => {
    Alert.alert('Remove block?', 'This slot becomes available for new showing assignments.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const res = await unblockSlot(slotId);
          if (res.error) Alert.alert('Could not remove block', res.error);
          else void load();
        },
      },
    ]);
  };

  if (loading) return <LoadingScreen />;

  return (
    <Screen edges="none">
      <Header title={title} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}>
        {/* Date hero */}
        <View
          className={cn(
            'flex-row items-center justify-between rounded-card border p-4',
            diff === 0 ? 'border-2 border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg',
          )}
        >
          <View>
            <Caption className="font-semibold uppercase tracking-wider">{relativeLabel(diff)}</Caption>
            <Heading level="h2" className="mt-0.5">
              {WEEKDAYS[d.getDay()]}
            </Heading>
            <Body muted className="mt-0.5">
              {MONTHS_LONG[d.getMonth()]} {d.getDate()}, {d.getFullYear()}
            </Body>
          </View>
          {readOnly ? (
            <View className="flex-row items-center gap-1.5 self-start rounded-pill bg-card-border/60 px-3 py-1.5">
              <Lock size={13} color={colors.ink.secondary} strokeWidth={2} />
              <Caption className="font-semibold text-ink-secondary">View only</Caption>
            </View>
          ) : null}
        </View>

        {readOnly ? (
          <View className="flex-row items-center gap-2 rounded-field bg-neutral-bg px-3.5 py-3">
            <CalendarOff size={16} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="flex-1 leading-5">
              This day has passed. Unstarted showings can still be rescheduled.
            </Caption>
          </View>
        ) : broker?.is_blocked ? (
          <Card className="bg-warning-bg">
            <Caption className="leading-5 text-warning">
              City Admin has paused new showing assignments. Existing showings below are unaffected.
            </Caption>
          </Card>
        ) : null}

        {slots.map(({ cfg, slot }) => (
          <SlotCard
            key={cfg.index}
            cfg={cfg}
            slot={slot}
            readOnly={readOnly}
            slotPassed={slotEndPassed(cfg.end)}
            colors={colors}
            onBlock={(type) => doBlock(cfg.index, type)}
            onUnblock={() => slot.id && doUnblock(slot.id)}
            onStart={() =>
              slot.showing_request_id && router.push({ pathname: '/showing/[id]', params: { id: slot.showing_request_id } })
            }
            onReschedule={() => setReschedule(slot)}
          />
        ))}
      </ScrollView>

      <RescheduleModal
        slot={reschedule}
        onClose={() => setReschedule(null)}
        onDone={() => {
          setReschedule(null);
          void load();
        }}
      />
    </Screen>
  );
}

function SlotCard({
  cfg,
  slot,
  readOnly,
  slotPassed,
  colors,
  onBlock,
  onUnblock,
  onStart,
  onReschedule,
}: {
  cfg: { index: number; start: string; end: string };
  slot: CalendarSlot;
  readOnly: boolean;
  slotPassed: boolean;
  colors: ReturnType<typeof useThemeColors>;
  onBlock: (type: 'personal_time' | 'company_activity') => void;
  onUnblock: () => void;
  onStart: () => void;
  onReschedule: () => void;
}) {
  const ro = readOnly || slotPassed;
  const color = dotColor(colors, slot.slot_type);
  const statusLabel =
    slot.slot_type === 'completed' && (slot.showing_outcome_v2 ?? slot.showing_outcome)
      ? OUTCOME_LABEL[(slot.showing_outcome_v2 ?? slot.showing_outcome)!] ?? SLOT_LABEL.completed
      : SLOT_LABEL[slot.slot_type];

  // For showing_scheduled slots we always want to surface action buttons —
  // the only hard exception is a cancelled showing (nothing actionable).
  // Cancelled, or the customer did not come: the showing is over and nothing is actionable.
  const showingState = toShowingState(slot.showing_status_v2, slot.showing_status);
  const showingCancelled =
    slot.slot_type === 'showing_scheduled' && (showingState === 'cancelled' || showingState === 'no_show');
  // Slot time has passed on today AND showing is still actionable.
  const isOverdue = slot.slot_type === 'showing_scheduled' && !showingCancelled && slotPassed && !readOnly;
  // Past day with an unstarted (or unfinished) showing.
  const isPastUnstarted = slot.slot_type === 'showing_scheduled' && !showingCancelled && readOnly;

  // Dim only non-showing past slots; overdue showings keep full opacity so they stand out.
  const dimCard = slotPassed && slot.slot_type !== 'completed' && slot.slot_type !== 'showing_scheduled';

  return (
    <Card className={cn('gap-3 p-4', dimCard && 'opacity-60')}>
      {/* Header: accent bar + time + status chip */}
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2.5">
          <View style={{ backgroundColor: isOverdue || isPastUnstarted ? colors.warning : color }} className="h-9 w-1 rounded-full" />
          <View>
            <Heading level="h3">
              {cfg.start} – {cfg.end}
            </Heading>
            <Caption>{slotPassed ? `Slot ${cfg.index} · Ended` : `Slot ${cfg.index}`}</Caption>
          </View>
        </View>
        <View
          style={{ backgroundColor: isOverdue || isPastUnstarted ? `${colors.warning}22` : `${color}22` }}
          className="flex-row items-center gap-1.5 rounded-pill px-3 py-1.5"
        >
          <View style={{ backgroundColor: isOverdue || isPastUnstarted ? colors.warning : color }} className="h-2 w-2 rounded-full" />
          <Text style={{ color: isOverdue || isPastUnstarted ? colors.warning : color }} className="text-[12px] font-bold">
            {isOverdue || isPastUnstarted ? 'Not Started' : statusLabel}
          </Text>
        </View>
      </View>

      {/* Available */}
      {slot.slot_type === 'available' ? (
        ro ? (
          <Caption className="text-ink-muted">
            {slotPassed ? 'This time has passed — nothing scheduled.' : 'No activity was scheduled.'}
          </Caption>
        ) : (
          <View className="flex-row gap-3">
            <Button
              label="Personal"
              variant="secondary"
              size="sm"
              className="flex-1"
              leftIcon={<Coffee size={15} color={colors.brand.dark} strokeWidth={2} />}
              onPress={() => onBlock('personal_time')}
            />
            <Button
              label="Company"
              variant="secondary"
              size="sm"
              className="flex-1"
              leftIcon={<Briefcase size={15} color={colors.brand.dark} strokeWidth={2} />}
              onPress={() => onBlock('company_activity')}
            />
          </View>
        )
      ) : null}

      {/* Personal / company block */}
      {(slot.slot_type === 'personal_time' || slot.slot_type === 'company_activity') && !ro && slot.id ? (
        <Button label="Remove Block" variant="ghost" size="sm" onPress={onUnblock} />
      ) : null}

      {/* Scheduled showing */}
      {slot.slot_type === 'showing_scheduled' ? (
        <View className="gap-3 rounded-field bg-neutral-bg p-3">
          <View className="gap-1">
            <Row label="Property" value={slot.property_title ?? '—'} />
            <Row label="Tenant" value={slot.tenant_name ?? '—'} />
          </View>
          {slot.tenant_phone ? (
            <View className="flex-row gap-3">
              <Button
                label="Call"
                variant="secondary"
                size="sm"
                className="flex-1"
                leftIcon={<Phone size={16} color={colors.brand.dark} strokeWidth={2} />}
                onPress={() => Linking.openURL(`tel:${slot.tenant_phone}`)}
              />
              <Button
                label="WhatsApp"
                variant="secondary"
                size="sm"
                className="flex-1"
                leftIcon={<MessageCircle size={16} color={colors.brand.dark} strokeWidth={2} />}
                onPress={() => {
                  const u = whatsappUrl(slot.tenant_phone);
                  if (u) void Linking.openURL(u);
                }}
              />
            </View>
          ) : null}

          {showingCancelled ? (
            <Caption className="text-ink-muted">
              {showingState === 'no_show' ? 'The customer did not attend this showing.' : 'This showing was cancelled.'}
            </Caption>
          ) : isOverdue ? (
            // Today's slot time has passed — tenant may be running late.
            // Both Start (if tenant arrives) and Reschedule are available.
            <>
              <View className="flex-row items-center gap-2 rounded-field border border-warning/30 bg-warning-bg px-3 py-2.5">
                <Clock size={14} color={colors.warning} strokeWidth={2} />
                <Caption className="flex-1 leading-5 text-warning">
                  Scheduled time has passed. Start if the tenant is present, or reschedule.
                </Caption>
              </View>
              <View className="flex-row gap-3">
                <Button
                  label="Start Showing"
                  size="sm"
                  className="flex-1"
                  leftIcon={<PlayCircle size={16} color={colors.white} strokeWidth={2} />}
                  onPress={onStart}
                />
                <Button
                  label="Reschedule"
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  leftIcon={<RefreshCw size={16} color={colors.brand.dark} strokeWidth={2} />}
                  onPress={onReschedule}
                />
              </View>
            </>
          ) : isPastUnstarted ? (
            // Past day showing never started — reschedule to a new time.
            <>
              <View className="flex-row items-center gap-2 rounded-field border border-warning/30 bg-warning-bg px-3 py-2.5">
                <AlertTriangle size={14} color={colors.warning} strokeWidth={2} />
                <Caption className="flex-1 leading-5 text-warning">
                  This showing was not started. Reschedule to a new time.
                </Caption>
              </View>
              <Button
                label="Reschedule"
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw size={16} color={colors.brand.dark} strokeWidth={2} />}
                onPress={onReschedule}
              />
            </>
          ) : (
            // Normal upcoming or in-progress showing.
            <View className="flex-row gap-3">
              <Button
                label="Start Showing"
                size="sm"
                className="flex-1"
                leftIcon={<PlayCircle size={16} color={colors.white} strokeWidth={2} />}
                onPress={onStart}
              />
              <Button
                label="Reschedule"
                variant="secondary"
                size="sm"
                className="flex-1"
                leftIcon={<RefreshCw size={16} color={colors.brand.dark} strokeWidth={2} />}
                onPress={onReschedule}
              />
            </View>
          )}
        </View>
      ) : null}

      {/* Completed */}
      {slot.slot_type === 'completed' ? (
        <View className="flex-row items-center gap-2 rounded-field bg-neutral-bg px-3 py-2.5">
          <CheckCircle2 size={16} color={colors.slot.done} strokeWidth={2} />
          <Caption className="flex-1">{slot.property_title ?? 'Showing conducted'}</Caption>
        </View>
      ) : null}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-3">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="flex-1 text-right font-semibold text-ink" numberOfLines={1}>
        {value}
      </Caption>
    </View>
  );
}

function RescheduleModal({ slot, onClose, onDone }: { slot: CalendarSlot | null; onClose: () => void; onDone: () => void }) {
  const colors = useThemeColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const days = useMemo(() => {
    const out: { key: string; wd: string; day: number; mon: string }[] = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({ key, wd: WEEKDAYS_SHORT[d.getDay()], day: d.getDate(), mon: MONTHS[d.getMonth()] });
    }
    return out;
  }, []);

  const [day, setDay] = useState(days[0].key);

  // For today, disable slots whose start time has already passed.
  const now = new Date();
  const isToday = day === days[0].key;

  const pick = async (slotIndex: number) => {
    if (!slot?.showing_request_id) return;
    setBusy(true);
    setError(undefined);
    const res = await rescheduleShowing(slot.showing_request_id, day, slotIndex);
    setBusy(false);
    if (res.error) return setError(res.error);
    onDone();
  };

  return (
    <Modal visible={!!slot} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/50" onPress={onClose}>
        <Pressable className="max-h-[82%] gap-4 rounded-t-card bg-neutral-bg p-5 pb-8" onPress={() => {}}>
          <View className="items-center">
            <View className="h-1.5 w-10 rounded-full bg-card-border" />
          </View>
          <View className="gap-1">
            <Heading level="h2">Reschedule Showing</Heading>
            <Body muted className="text-[13px] leading-5">
              Pick a new day and an available time slot. The tenant is notified automatically.
            </Body>
          </View>

          <View className="gap-2">
            <Caption className="font-bold uppercase tracking-wider">Day</Caption>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {days.map((dd) => {
                const active = day === dd.key;
                return (
                  <Pressable
                    key={dd.key}
                    onPress={() => setDay(dd.key)}
                    className={cn(
                      'items-center rounded-field border px-4 py-2.5',
                      active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
                    )}
                  >
                    <Caption className={cn('font-semibold', active ? 'text-white' : 'text-ink-muted')}>{dd.wd}</Caption>
                    <Body className={cn('font-bold', active ? 'text-white' : 'text-ink')}>{dd.day}</Body>
                    <Caption className={cn(active ? 'text-white/80' : 'text-ink-muted')}>{dd.mon}</Caption>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View className="gap-2">
            <Caption className="font-bold uppercase tracking-wider">Time</Caption>
            {appConfig.daySlots.map((s) => {
              const [h, m] = s.start.split(':').map(Number);
              const passed = isToday && (h < now.getHours() || (h === now.getHours() && m <= now.getMinutes()));
              return (
                <Pressable
                  key={s.index}
                  disabled={busy || passed}
                  onPress={() => pick(s.index)}
                  className={cn(
                    'flex-row items-center justify-between rounded-field border px-4 py-3.5',
                    passed ? 'border-card-border bg-neutral-bg opacity-40' : 'border-card-border bg-card-bg active:bg-brand-tint',
                  )}
                >
                  <Body className="font-semibold">
                    {s.start} – {s.end}
                  </Body>
                  {passed ? (
                    <Caption>Passed</Caption>
                  ) : (
                    <Plus size={18} color={colors.brand.primary} strokeWidth={2} />
                  )}
                </Pressable>
              );
            })}
          </View>

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          <Button label="Cancel" variant="ghost" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
