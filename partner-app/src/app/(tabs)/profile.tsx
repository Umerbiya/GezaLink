import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import {
  BadgeCheck,
  Bell,
  BellRing,
  ChevronRight,
  Clock3,
  KeyRound,
  LogOut,
  Moon,
  ShieldCheck,
  User,
} from 'lucide-react-native';
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate } from '@/lib/format';
import { tierLabel } from '@/lib/labels';
import { formatPhoneLocal as phoneLocal } from '@/lib/phone';
import { publicUrl } from '@/services/storage';
import { useAuth } from '@/providers/auth-provider';
import { useTheme, useThemeColors } from '@/providers/theme-provider';

export default function Profile() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker, signOut } = useAuth();
  const { pref, setPref } = useTheme();

  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const roleLabel = isSubcityAdmin ? 'SubCity Admin' : tierLabel(broker?.tier);

  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const avatarUrl = publicUrl(broker?.avatar_url);

  return (
    <ScrollView
      className="flex-1 bg-neutral-bg"
      contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: 40 }}
    >
      {/* Identity */}
      <View className="items-center gap-3 px-5">
        {avatarUrl ? (
          <Image
            source={{ uri: avatarUrl }}
            style={{ width: 80, height: 80, borderRadius: 40 }}
            contentFit="cover"
          />
        ) : (
          <View className="h-20 w-20 items-center justify-center rounded-full bg-brand-primary">
            <Heading level="h1" className="text-white">
              {initials}
            </Heading>
          </View>
        )}
        <View className="items-center gap-1">
          <Heading level="h2">{broker?.full_name}</Heading>
          <View className="flex-row items-center gap-2">
            <Badge label={roleLabel} tone="brand" icon={<BadgeCheck size={12} color={colors.brand.dark} strokeWidth={2.5} />} />
            <Caption>· {broker?.subcity_name} SubCity</Caption>
          </View>
        </View>
      </View>

      {/* Contact */}
      <Card className="mx-5 mt-6 gap-3">
        <Row label="Phone" value={phoneLocal(broker?.phone)} />
        <Row label="Email" value={broker?.email ?? '—'} />
        <Row label="Member Since" value={broker?.member_since ? formatDate(broker.member_since) : '—'} />
      </Card>

      {/* Documents — broker-specific (SubCity Admins have none here) */}
      {isSubcityAdmin ? null : (
        <>
          <SectionLabel>Documents</SectionLabel>
          <Card className="mx-5 gap-3">
            <DocRow label="National ID" verified={broker?.identity_status === 'verified'} />
            <DocRow label="Business License" verified={broker?.license_status === 'verified'} pending={broker?.license_status !== 'verified'} />
          </Card>
        </>
      )}

      {/* Status */}
      <SectionLabel>{isSubcityAdmin ? 'Status' : 'Broker Status'}</SectionLabel>
      <Card className="mx-5">
        {broker?.is_blocked ? (
          <View className="flex-row items-center gap-2">
            <ShieldCheck size={18} color={colors.danger} strokeWidth={2} />
            <Body className="font-semibold text-danger">Restricted by City Admin</Body>
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <BadgeCheck size={18} color={colors.success} strokeWidth={2} />
            <Body className="font-semibold text-success">Active</Body>
          </View>
        )}
      </Card>

      {/* Account */}
      <SectionLabel>Account</SectionLabel>
      <Card className="mx-5 gap-1 p-2">
        <MenuItem icon={<User size={18} color={colors.ink.secondary} strokeWidth={2} />} label="Edit Profile" onPress={() => router.push('/edit-profile')} />
        <MenuItem icon={<KeyRound size={18} color={colors.ink.secondary} strokeWidth={2} />} label="Change Password" onPress={() => router.push('/change-password')} />
        <MenuItem icon={<Bell size={18} color={colors.ink.secondary} strokeWidth={2} />} label="Notifications" onPress={() => router.push('/notifications')} />
        <MenuItem icon={<BellRing size={18} color={colors.ink.secondary} strokeWidth={2} />} label="Notification Preferences" onPress={() => router.push('/notification-preferences')} />
      </Card>

      {/* Appearance */}
      <SectionLabel>Appearance</SectionLabel>
      <Card className="mx-5 gap-3">
        <View className="flex-row items-center gap-2">
          <Moon size={16} color={colors.ink.secondary} strokeWidth={2} />
          <Caption className="font-medium text-ink-secondary">Theme</Caption>
        </View>
        <Segmented
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          value={pref}
          onChange={(v) => setPref(v as 'system' | 'light' | 'dark')}
        />
      </Card>

      <View className="mt-8 px-5">
        <Pressable
          accessibilityRole="button"
          onPress={() => signOut()}
          className="flex-row items-center justify-center gap-2 rounded-field border border-danger/30 bg-danger-bg py-3.5"
        >
          <LogOut size={18} color={colors.danger} strokeWidth={2} />
          <Body className="font-semibold text-danger">Log Out</Body>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function SectionLabel({ children }: { children: string }) {
  return <Caption className="mb-2 mt-6 px-5 font-semibold uppercase tracking-wider text-ink-muted">{children}</Caption>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="font-semibold text-ink">{value}</Caption>
    </View>
  );
}

function DocRow({ label, verified, pending }: { label: string; verified?: boolean; pending?: boolean }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      {verified ? (
        <View className="flex-row items-center gap-1">
          <BadgeCheck size={14} color={colors.success} strokeWidth={2} />
          <Caption className="text-success">Verified</Caption>
        </View>
      ) : (
        <View className="flex-row items-center gap-1">
          <Clock3 size={13} color={colors.warning} strokeWidth={2} />
          <Caption className="text-warning">Under Review</Caption>
        </View>
      )}
    </View>
  );
}

function MenuItem({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-3 rounded-field px-3 py-3 active:bg-brand-tint">
      {icon}
      <Body className="flex-1 font-medium">{label}</Body>
      <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
    </Pressable>
  );
}
