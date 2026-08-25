import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { BadgeCheck, ChevronRight, Clock3, User } from 'lucide-react-native';
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate } from '@/lib/format';
import { formatPhoneLocal as phoneLocal } from '@/lib/phone';
import { publicUrl } from '@/services/storage';
import { useAuth } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';
import type { TranslationKey } from '@/i18n/translations';
import type { BrokerTier } from '@/types';

export default function ProfileScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const { t } = useI18n();

  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const roleLabel = isSubcityAdmin ? t('role.subcityAdmin') : t(tierKey(broker?.tier));

  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const avatarUrl = publicUrl(broker?.avatar_url);

  return (
    <Screen>
      <Header title={t('profile.pageTitle')} />
      <ScrollView contentContainerStyle={{ paddingTop: 16, paddingBottom: 32 }}>
        {/* Identity strip (read-only — picture editing lives on Account) */}
        <View className="mx-5 flex-row items-center gap-3">
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={{ width: 56, height: 56, borderRadius: 28 }} contentFit="cover" />
          ) : (
            <View className="h-14 w-14 items-center justify-center rounded-full bg-brand-primary">
              <Heading level="h2" className="text-white">
                {initials}
              </Heading>
            </View>
          )}
          <View className="flex-1 gap-1">
            <Heading level="h2">{broker?.full_name}</Heading>
            <Badge label={roleLabel} tone="brand" icon={<BadgeCheck size={12} color={colors.brand.dark} strokeWidth={2.5} />} />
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
              <DocRow label={t('profile.businessLicense')} verified={broker?.license_status === 'verified'} />
            </Card>
          </>
        )}

        <SectionLabel>{t('profile.account')}</SectionLabel>
        <Card className="mx-5 gap-1 p-2">
          <MenuItem icon={<User size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.editProfile')} onPress={() => router.push('/edit-profile')} />
        </Card>
      </ScrollView>
    </Screen>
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

function DocRow({ label, verified }: { label: string; verified?: boolean }) {
  const colors = useThemeColors();
  const { t } = useI18n();
  return (
    <View className="flex-row items-center justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      {verified ? (
        <View className="flex-row items-center gap-1">
          <BadgeCheck size={14} color={colors.success} strokeWidth={2} />
          <Caption className="text-success">{t('common.verified')}</Caption>
        </View>
      ) : (
        <View className="flex-row items-center gap-1">
          <Clock3 size={13} color={colors.warning} strokeWidth={2} />
          <Caption className="text-warning">{t('common.underReview')}</Caption>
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
