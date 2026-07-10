import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, MessageCircle, Phone, PlayCircle, RefreshCw } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { OUTCOME_LABEL, SLOT_LABEL } from '@/lib/labels';
import { whatsappUrl } from '@/lib/phone';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { blockSlot, listSlots, rescheduleShowing, unblockSlot } from '@/services/schedule';
import type { CalendarSlot, SlotType } from '@/types';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dotColor(colors: ReturnType<typeof useThemeColors>, type: SlotType): string {
  return {
    available: colors.slot.available,
    showing_scheduled: colors.slot.scheduled,
    personal_time: colors.slot.personal,
    company_activity: colors.slot.company,
    completed: colors.slot.done,
  }[type];
}

export default function DailyDetail() {
  const { date } = useLocalSearchParams<{ date: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const [rows, setRows] = useState<CalendarSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [reschedule, setReschedule] = useState<CalendarSlot | null>(null);

  const load = useCallback(async () => {
    const res = await listSlots(date, date);
    setRows(res.data ?? []);
    setLoading(false);
  }, [date]);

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
  const title = `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;

  const doBlock = async (idx: number, type: 'personal_time' | 'company_activity') => {
    const res = await blockSlot(date, idx, type);
    if (res.error) Alert.alert('Could not block', res.error);
    else void load();
  };
  const doUnblock = async (slotId: string) => {
    const res = await unblockSlot(slotId);
    if (res.error) Alert.alert('Could not remove block', res.error);
    else void load();
  };

  if (loading) return <LoadingScreen />;

  return (
    <Screen edges="none">
      <Header title={title} />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 32 }}>
        {broker?.is_blocked ? (
          <Card className="bg-warning-bg">
            <Caption className="text-warning">
              City Admin has paused new showing assignments. Existing showings below are unaffected.
            </Caption>
          </Card>
        ) : null}

        {slots.map(({ cfg, slot }) => (
          <Card key={cfg.index} className="gap-3">
            <View className="flex-row items-center justify-between">
              <Heading level="h3">
                {cfg.start} – {cfg.end}
              </Heading>
              <View className="flex-row items-center gap-1.5">
                <View style={{ backgroundColor: dotColor(colors, slot.slot_type) }} className="h-2.5 w-2.5 rounded-full" />
                <Caption className="font-semibold">
                  {slot.slot_type === 'completed' && slot.showing_outcome
                    ? OUTCOME_LABEL[slot.showing_outcome] ?? SLOT_LABEL.completed
                    : SLOT_LABEL[slot.slot_type]}
                </Caption>
              </View>
            </View>

            {slot.slot_type === 'available' ? (
              <View className="flex-row gap-3">
                <Button label="Block as Personal" variant="secondary" size="sm" className="flex-1" onPress={() => doBlock(cfg.index, 'personal_time')} />
                <Button label="Block as Company" variant="secondary" size="sm" className="flex-1" onPress={() => doBlock(cfg.index, 'company_activity')} />
              </View>
            ) : null}

            {(slot.slot_type === 'personal_time' || slot.slot_type === 'company_activity') && slot.id ? (
              <Button label="Remove Block" variant="ghost" size="sm" onPress={() => doUnblock(slot.id!)} />
            ) : null}

            {slot.slot_type === 'showing_scheduled' ? (
              <View className="gap-3 rounded-field bg-neutral-bg p-3">
                <View className="gap-0.5">
                  <Row label="Property" value={slot.property_title ?? '—'} />
                  {slot.lead_ref ? <Row label="Lead Ref" value={slot.lead_ref} /> : null}
                  <Row label="Tenant" value={slot.tenant_name ?? '—'} />
                </View>
                {slot.tenant_phone ? (
                  <View className="flex-row gap-3">
                    <Button label="Call" variant="secondary" size="sm" className="flex-1" leftIcon={<Phone size={16} color={colors.brand.dark} strokeWidth={2} />} onPress={() => Linking.openURL(`tel:${slot.tenant_phone}`)} />
                    <Button label="WhatsApp" variant="secondary" size="sm" className="flex-1" leftIcon={<MessageCircle size={16} color={colors.brand.dark} strokeWidth={2} />} onPress={() => { const u = whatsappUrl(slot.tenant_phone); if (u) void Linking.openURL(u); }} />
                  </View>
                ) : null}
                <View className="flex-row gap-3">
                  <Button
                    label="Start Showing"
                    size="sm"
                    className="flex-1"
                    leftIcon={<PlayCircle size={16} color={colors.white} strokeWidth={2} />}
                    onPress={() => slot.showing_request_id && router.push({ pathname: '/showing/[id]', params: { id: slot.showing_request_id } })}
                  />
                  <Button label="Reschedule" variant="secondary" size="sm" className="flex-1" leftIcon={<RefreshCw size={16} color={colors.brand.dark} strokeWidth={2} />} onPress={() => setReschedule(slot)} />
                </View>
              </View>
            ) : null}

            {slot.slot_type === 'completed' ? (
              <View className="flex-row items-center gap-1.5">
                <CheckCircle2 size={15} color={colors.slot.done} strokeWidth={2} />
                <Caption>{slot.property_title ?? 'Showing conducted'}</Caption>
              </View>
            ) : null}
          </Card>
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

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="font-semibold text-ink" numberOfLines={1}>
        {value}
      </Caption>
    </View>
  );
}

function RescheduleModal({ slot, onClose, onDone }: { slot: CalendarSlot | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const days = useMemo(() => {
    const out: { key: string; label: string }[] = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({ key, label: `${WEEKDAYS[d.getDay()].slice(0, 3)} ${MONTHS[d.getMonth()]} ${d.getDate()}` });
    }
    return out;
  }, []);

  const [day, setDay] = useState(days[0].key);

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
      <Pressable className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable className="max-h-[80%] gap-3 rounded-t-card bg-neutral-bg p-4 pb-8" onPress={() => {}}>
          <View className="items-center">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <Heading level="h3">Reschedule Showing</Heading>
          <Body muted className="text-[13px]">
            Pick a new day and an available time slot. The tenant is notified automatically.
          </Body>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {days.map((d) => (
              <Pressable
                key={d.key}
                onPress={() => setDay(d.key)}
                className={`rounded-pill border px-3.5 py-2 ${day === d.key ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg'}`}
              >
                <Caption className={`font-semibold ${day === d.key ? 'text-white' : 'text-ink-secondary'}`}>{d.label}</Caption>
              </Pressable>
            ))}
          </ScrollView>

          <View className="gap-2">
            {appConfig.daySlots.map((s) => (
              <Button key={s.index} label={`${s.start} – ${s.end}`} variant="secondary" loading={busy} onPress={() => pick(s.index)} />
            ))}
          </View>

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          <Button label="Cancel" variant="ghost" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
