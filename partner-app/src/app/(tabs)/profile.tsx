import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import {
  BadgeCheck,
  Bell,
  BellRing,
  ChevronRight,
  Clock3,
  KeyRound,
  Languages,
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
import { formatPhoneLocal as phoneLocal } from '@/lib/phone';
import { LOCALE_LABEL, type Locale, type TranslationKey } from '@/i18n/translations';
import { publicUrl } from '@/services/storage';
import { useAuth } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { useTheme, useThemeColors } from '@/providers/theme-provider';
import type { BrokerTier } from '@/types';

export default function Profile() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker, signOut } = useAuth();
  const { pref, setPref } = useTheme();
  const { t, locale, setLocale } = useI18n();

  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const roleLabel = isSubcityAdmin ? t('role.subcityAdmin') : t(tierKey(broker?.tier));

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
            <Caption>· {broker?.subcity_name} {t('common.subcity')}</Caption>
          </View>
        </View>
      </View>

      {/* Contact */}
      <Card className="mx-5 mt-6 gap-3">
        <Row label={t('profile.phone')} value={phoneLocal(broker?.phone)} />
        <Row label={t('profile.email')} value={broker?.email ?? '—'} />
        <Row label={t('profile.memberSince')} value={broker?.member_since ? formatDate(broker.member_since) : '—'} />
      </Card>

      {/* Documents — broker-specific (SubCity Admins have none here) */}
      {isSubcityAdmin ? null : (
        <>
          <SectionLabel>{t('profile.documents')}</SectionLabel>
          <Card className="mx-5 gap-3">
            <DocRow label={t('profile.nationalId')} verified={broker?.identity_status === 'verified'} />
            <DocRow label={t('profile.businessLicense')} verified={broker?.license_status === 'verified'} pending={broker?.license_status !== 'verified'} />
          </Card>
        </>
      )}

      {/* Status */}
      <SectionLabel>{isSubcityAdmin ? t('profile.status') : t('profile.brokerStatus')}</SectionLabel>
      <Card className="mx-5">
        {broker?.is_blocked ? (
          <View className="flex-row items-center gap-2">
            <ShieldCheck size={18} color={colors.danger} strokeWidth={2} />
            <Body className="font-semibold text-danger">{t('profile.restricted')}</Body>
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <BadgeCheck size={18} color={colors.success} strokeWidth={2} />
            <Body className="font-semibold text-success">{t('common.active')}</Body>
          </View>
        )}
      </Card>

      {/* Account */}
      <SectionLabel>{t('profile.account')}</SectionLabel>
      <Card className="mx-5 gap-1 p-2">
        <MenuItem icon={<User size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.editProfile')} onPress={() => router.push('/edit-profile')} />
        <MenuItem icon={<KeyRound size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.changePassword')} onPress={() => router.push('/change-password')} />
        <MenuItem icon={<Bell size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.notifications')} onPress={() => router.push('/notifications')} />
        <MenuItem icon={<BellRing size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.notificationPreferences')} onPress={() => router.push('/notification-preferences')} />
      </Card>

      {/* Appearance */}
      <SectionLabel>{t('profile.appearance')}</SectionLabel>
      <Card className="mx-5 gap-3">
        <View className="flex-row items-center gap-2">
          <Moon size={16} color={colors.ink.secondary} strokeWidth={2} />
          <Caption className="font-medium text-ink-secondary">{t('profile.theme')}</Caption>
        </View>
        <Segmented
          options={[
            { value: 'system', label: t('theme.system') },
            { value: 'light', label: t('theme.light') },
            { value: 'dark', label: t('theme.dark') },
          ]}
          value={pref}
          onChange={(v) => setPref(v as 'system' | 'light' | 'dark')}
        />
      </Card>

      {/* Language */}
      <SectionLabel>{t('profile.language')}</SectionLabel>
      <Card className="mx-5 gap-3">
        <View className="flex-row items-center gap-2">
          <Languages size={16} color={colors.ink.secondary} strokeWidth={2} />
          <Caption className="font-medium text-ink-secondary">{t('profile.language')}</Caption>
        </View>
        <Segmented
          options={[
            { value: 'en', label: LOCALE_LABEL.en },
            { value: 'am', label: LOCALE_LABEL.am },
          ]}
          value={locale}
          onChange={(v) => setLocale(v as Locale)}
        />
      </Card>

      <View className="mt-8 px-5">
        <Pressable
          accessibilityRole="button"
          onPress={() => signOut()}
          className="flex-row items-center justify-center gap-2 rounded-field border border-danger/30 bg-danger-bg py-3.5"
        >
          <LogOut size={18} color={colors.danger} strokeWidth={2} />
          <Body className="font-semibold text-danger">{t('profile.logOut')}</Body>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function tierKey(tier: BrokerTier | null | undefined): TranslationKey {
  switch (tier) {
    case 'premium':
      return 'tier.premium';
    case 'verified':
      return 'tier.verified';
    case 'standard':
      return 'tier.standard';
    default:
      return 'tier.broker';
  }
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
