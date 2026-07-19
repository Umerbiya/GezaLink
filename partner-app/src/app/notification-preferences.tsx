import { useFocusEffect } from 'expo-router';
import { Bell, Building2, CalendarClock, Handshake, ShieldCheck } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';
import { getNotificationPrefs, updateNotificationPrefs } from '@/services/notifications';
import type { NotificationPrefs } from '@/types';

const DEFAULT_PREFS: NotificationPrefs = {
  push_enabled: true,
  listings: true,
  deals: true,
  showings: true,
  account: true,
};

export default function NotificationPreferences() {
  const colors = useThemeColors();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await getNotificationPrefs();
    setPrefs(res.data ?? DEFAULT_PREFS);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Optimistic write-through: flip locally, persist the whole object, revert on error.
  const set = async (patch: Partial<NotificationPrefs>) => {
    if (!prefs || saving) return;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setSaving(true);
    const res = await updateNotificationPrefs(next);
    setSaving(false);
    if (res.error) setPrefs(prefs); // revert
  };

  if (!prefs) return <LoadingScreen />;

  const categoriesDisabled = !prefs.push_enabled;

  return (
    <Screen edges="none">
      <Header title="Notification Preferences" />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
        <Card className="gap-3">
          <Row
            icon={<Bell size={18} color={colors.brand.primary} strokeWidth={2} />}
            title="Push notifications"
            subtitle="Master switch for banners on this device. Your in-app inbox is always kept."
            value={prefs.push_enabled}
            onChange={(v) => set({ push_enabled: v })}
          />
        </Card>

        <Caption className="px-1 font-semibold uppercase tracking-wider text-ink-muted">Categories</Caption>
        <Card className={categoriesDisabled ? 'gap-3 opacity-50' : 'gap-3'}>
          <Row
            icon={<Building2 size={18} color={colors.ink.secondary} strokeWidth={2} />}
            title="Listings"
            subtitle="Approvals, rejections, and admin suspensions"
            value={prefs.listings}
            disabled={categoriesDisabled}
            onChange={(v) => set({ listings: v })}
          />
          <Divider />
          <Row
            icon={<Handshake size={18} color={colors.ink.secondary} strokeWidth={2} />}
            title="Deals & Commissions"
            subtitle="Verification, payments, and payouts"
            value={prefs.deals}
            disabled={categoriesDisabled}
            onChange={(v) => set({ deals: v })}
          />
          <Divider />
          <Row
            icon={<CalendarClock size={18} color={colors.ink.secondary} strokeWidth={2} />}
            title="Showings"
            subtitle="Assignments, reschedules, and reminders"
            value={prefs.showings}
            disabled={categoriesDisabled}
            onChange={(v) => set({ showings: v })}
          />
          <Divider />
          <Row
            icon={<ShieldCheck size={18} color={colors.ink.secondary} strokeWidth={2} />}
            title="Account"
            subtitle="Tier changes and access restrictions"
            value={prefs.account}
            disabled={categoriesDisabled}
            onChange={(v) => set({ account: v })}
          />
        </Card>

        <Caption className="px-1 leading-5 text-ink-muted">
          Turning a category off stops push banners for it — you can still find everything in your
          notification inbox.
        </Caption>
      </ScrollView>
    </Screen>
  );
}

function Row({
  icon,
  title,
  subtitle,
  value,
  disabled,
  onChange,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View className="flex-row items-center gap-3">
      {icon}
      <View className="flex-1">
        <Body className="font-semibold">{title}</Body>
        <Caption className="mt-0.5">{subtitle}</Caption>
      </View>
      <Switch value={value} disabled={disabled} onValueChange={onChange} />
    </View>
  );
}

function Divider() {
  return <View className="h-px bg-card-border" />;
}
