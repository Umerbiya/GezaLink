import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import {
  BadgeCheck,
  Bell,
  BellRing,
  Camera,
  ChevronRight,
  FileText,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
  User,
} from 'lucide-react-native';
import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { processImage } from '@/lib/image-processor';
import { LOCALE_LABEL, type Locale, type TranslationKey } from '@/i18n/translations';
import { pickImage, publicUrl, uploadProcessedImage } from '@/services/storage';
import { useAuth } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { useTheme, useThemeColors } from '@/providers/theme-provider';
import type { BrokerTier } from '@/types';

export default function Account() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const { broker, updateProfile, signOut } = useAuth();
  const { pref, setPref } = useTheme();
  const { t, locale, setLocale } = useI18n();
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const roleLabel = isSubcityAdmin ? t('role.subcityAdmin') : t(tierKey(broker?.tier));

  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const avatarUrl = publicUrl(broker?.avatar_url);

  const handlePickAvatar = async () => {
    const asset = await pickImage();
    if (!asset) return;
    setUploadingAvatar(true);
    try {
      const processed = await processImage(asset);
      const key = await uploadProcessedImage(processed.base64, 'broker-avatars');
      const result = await updateProfile({ avatar_url: key });
      if (result?.error) {
        Alert.alert('Upload failed', result.error);
      }
    } catch (e) {
      Alert.alert('Upload failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  return (
    <ScrollView
      className="flex-1 bg-neutral-bg"
      contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: tabBarHeight }}
    >
      {/* Status badge — top right, above the identity card */}
      <View className="mx-5 mb-2 flex-row justify-end">
        {broker?.is_blocked ? (
          <Badge
            label={t('profile.restricted')}
            tone="danger"
            icon={<ShieldCheck size={12} color={colors.danger} strokeWidth={2.5} />}
          />
        ) : (
          <Badge
            label={t('common.active')}
            tone="success"
            icon={<BadgeCheck size={12} color={colors.success} strokeWidth={2.5} />}
          />
        )}
      </View>

      {/* Identity */}
      <Card className="mx-5 items-center gap-3">
        <View className="relative">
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('profile.tapToChangePhoto')}
            onPress={handlePickAvatar}
            disabled={uploadingAvatar}
            className="absolute bottom-0 right-0 h-8 w-8 items-center justify-center rounded-full border-2 border-neutral-bg bg-brand-primary active:opacity-80"
          >
            {uploadingAvatar ? (
              <Loader2 size={16} color={colors.white} strokeWidth={2.5} />
            ) : (
              <Camera size={16} color={colors.white} strokeWidth={2.5} />
            )}
          </Pressable>
        </View>
        <View className="items-center gap-1">
          <Heading level="h2">{broker?.full_name}</Heading>
          <View className="flex-row items-center gap-2">
            <Badge label={roleLabel} tone="brand" icon={<BadgeCheck size={12} color={colors.brand.dark} strokeWidth={2.5} />} />
            <Caption>· {broker?.subcity_name} {t('common.subcity')}</Caption>
          </View>
        </View>

        <View className="my-1 h-px w-full bg-card-border" />

        {/* Appearance */}
        <View className="w-full gap-2">
          <Caption className="font-semibold uppercase tracking-wider text-ink-muted">{t('profile.appearance')}</Caption>
          <Segmented
            options={[
              { value: 'system', label: t('theme.system') },
              { value: 'light', label: t('theme.light') },
              { value: 'dark', label: t('theme.dark') },
            ]}
            value={pref}
            onChange={(v) => setPref(v as 'system' | 'light' | 'dark')}
          />
        </View>

        {/* Language */}
        <View className="w-full gap-2">
          <Caption className="font-semibold uppercase tracking-wider text-ink-muted">{t('profile.language')}</Caption>
          <Segmented
            options={[
              { value: 'en', label: LOCALE_LABEL.en },
              { value: 'am', label: LOCALE_LABEL.am },
            ]}
            value={locale}
            onChange={(v) => setLocale(v as Locale)}
          />
        </View>
      </Card>

      {/* Account — Premium brokers reach Offers here since Schedule takes its
          spot on the bottom tab bar (their bar is Dashboard/Listings/Deals/Schedule/Account). */}
      <SectionLabel>{t('profile.account')}</SectionLabel>
      <Card className="mx-5 gap-1 p-2">
        {!isSubcityAdmin && broker?.tier === 'premium' ? (
          <MenuItem
            icon={<FileText size={18} color={colors.ink.secondary} strokeWidth={2} />}
            label={t('profile.offers')}
            onPress={() => router.push('/(tabs)/offers')}
          />
        ) : null}
        <MenuItem icon={<User size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.pageTitle')} onPress={() => router.push('/profile')} />
        <MenuItem icon={<KeyRound size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.changePassword')} onPress={() => router.push('/change-password')} />
        <MenuItem icon={<Bell size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.notifications')} onPress={() => router.push('/notifications')} />
        <MenuItem icon={<BellRing size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.notificationPreferences')} onPress={() => router.push('/notification-preferences')} />
      </Card>

      {/* About */}
      <SectionLabel>{t('profile.about')}</SectionLabel>
      <Card className="mx-5 gap-1 p-2">
        <MenuItem icon={<Info size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.aboutGezalink')} onPress={() => router.push('/about')} />
        <MenuItem icon={<ShieldCheck size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.privacyPolicy')} onPress={() => router.push('/legal')} />
        <MenuItem icon={<FileText size={18} color={colors.ink.secondary} strokeWidth={2} />} label={t('profile.termsConditions')} onPress={() => router.push({ pathname: '/legal', params: { tab: 'terms' } })} />
        <MenuItem
          danger
          icon={<LogOut size={18} color={colors.danger} strokeWidth={2} />}
          label={t('profile.logOut')}
          onPress={() =>
            Alert.alert(t('profile.signOutConfirmTitle'), t('profile.signOutConfirmBody'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('profile.logOut'), style: 'destructive', onPress: () => signOut() },
            ])
          }
        />
      </Card>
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

function MenuItem({
  icon,
  label,
  onPress,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-3 rounded-field px-3 py-3 active:bg-brand-tint">
      {icon}
      <Body className={cn('flex-1 font-medium', danger && 'text-danger')}>{label}</Body>
      {danger ? null : <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />}
    </Pressable>
  );
}
