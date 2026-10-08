import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Bell,
  Bookmark,
  CalendarDays,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  FileText,
  Home,
  Info,
  LogOut,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  Tag,
  User,
} from 'lucide-react-native';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { getEmail, getFirstName, getFullName, getPhone } from '@/lib/user';
import { useAppointments } from '@/providers/appointments-provider';
import { useAuth } from '@/providers/auth-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useNotifications } from '@/providers/notifications-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { useTheme } from '@/providers/theme-provider';
import { buildDiscountSections } from '@/services/listings';
import { getMyAvatarUrl, resolveAvatarUrl } from '@/services/api/media-upload';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';

interface MenuItem {
  icon: IconComponent;
  label: string;
  hint?: string;
  /** Small count pill rendered next to the label (e.g. active discounts, unread items). */
  badge?: number;
  danger?: boolean;
  onPress: () => void;
}

function MenuRow({ item, first, last }: { item: MenuItem; first: boolean; last: boolean }) {
  const colors = useThemeColors();
  const Icon = item.icon;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={item.onPress}
      className={cn(
        'flex-row items-center gap-3 bg-card-bg px-4 py-3.5',
        first && 'rounded-t-card',
        last && 'rounded-b-card',
        !last && 'border-b border-card-border',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      <View
        className={cn(
          'h-9 w-9 items-center justify-center rounded-full',
          item.danger ? 'bg-danger-bg' : 'bg-brand-tint',
        )}
      >
        <Icon size={18} color={item.danger ? colors.danger : colors.brand.primary} strokeWidth={2} />
      </View>
      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <Body className={cn('text-[15px] font-medium', item.danger && 'text-danger')}>
            {item.label}
          </Body>
          {item.badge ? (
            <View className="min-w-[20px] items-center rounded-pill bg-danger px-1.5 py-px">
              <Caption className="text-[11px] font-bold text-white">{item.badge}</Caption>
            </View>
          ) : null}
        </View>
        {item.hint ? <Caption className="mt-0.5">{item.hint}</Caption> : null}
      </View>
      <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
    </Pressable>
  );
}

export default function AccountScreen() {
  const router = useRouter();
  const { user, signOut, isBroker } = useAuth();
  const { getByFilter } = useAppointments();
  const upcomingAppointments = getByFilter('upcoming');
  const { searches } = useSavedSearches();
  const { unreadCount } = useNotifications();
  const { listings } = useListings();
  // Mirrors the Discounts screen's own section split (buildDiscountSections), so the badge/hint
  // here always agrees with what tapping through to /discounts actually shows.
  const discountSections = buildDiscountSections(listings);
  const endingSoonCount = discountSections.find((s) => s.key === 'endingSoon')?.data.length ?? 0;
  const priceDropsCount = discountSections.find((s) => s.key === 'priceDrops')?.data.length ?? 0;
  const activeDiscountsCount = endingSoonCount + priceDropsCount;
  const { t, locale, setLocale } = useTranslation();
  const { preference, setPreference } = useTheme();
  const colors = useThemeColors();
  const tabBarHeight = useTabBarHeight();
  const [avatarKey, setAvatarKey] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    getMyAvatarUrl().then((key) => {
      if (active) setAvatarKey(key);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const confirmSignOut = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  const items: MenuItem[] = [
    // "List your property" (owner self-listing) is hidden for broker sessions —
    // brokers manage listings in partner-app, not here.
    ...(isBroker
      ? []
      : [
          {
            icon: Home,
            label: 'List your property',
            hint: 'Publish and manage your own listings',
            onPress: () => router.push('/owner'),
          } as MenuItem,
        ]),
    {
      icon: ClipboardList,
      label: t('requests.title'),
      hint: t('requests.menuHint'),
      onPress: () => router.push('/requests'),
    },
    {
      icon: CalendarDays,
      label: 'My appointments',
      hint:
        upcomingAppointments.length > 0
          ? `${upcomingAppointments.length} upcoming`
          : 'Track your property viewings',
      onPress: () => router.push('/appointments'),
    },
    {
      icon: Tag,
      label: 'Discounts',
      hint:
        endingSoonCount > 0
          ? t(endingSoonCount === 1 ? 'discovery.discountsEndingSoonOne' : 'discovery.discountsEndingSoonOther', {
              count: endingSoonCount,
            })
          : activeDiscountsCount > 0
            ? t(activeDiscountsCount === 1 ? 'discovery.discountsActiveOne' : 'discovery.discountsActiveOther', {
                count: activeDiscountsCount,
              })
            : 'Limited-time price drops & featured picks',
      badge: activeDiscountsCount,
      onPress: () => router.push('/discounts'),
    },
    {
      icon: CircleDollarSign,
      label: 'My offers',
      hint: 'Track and negotiate your offers',
      onPress: () => router.push('/offers'),
    },
    {
      icon: Bookmark,
      label: 'Saved searches',
      hint:
        searches.length > 0 ? `${searches.length} saved` : 'Get notified about new matches',
      onPress: () => router.push('/saved-searches'),
    },
    {
      icon: Bell,
      label: 'Notifications',
      hint: unreadCount > 0 ? `${unreadCount} unread` : 'Renewals, replies & alerts',
      onPress: () => router.push('/notifications'),
    },
    { icon: ShieldCheck, label: 'Privacy Policy', onPress: () => router.push('/legal') },
    {
      icon: FileText,
      label: 'Terms & Conditions',
      onPress: () => router.push({ pathname: '/legal', params: { tab: 'terms' } }),
    },
    { icon: Info, label: 'About Gezalink', onPress: () => router.push('/about') },
    { icon: LogOut, label: 'Sign out', danger: true, onPress: confirmSignOut },
  ];

  const firstName = getFirstName(user);
  const contactLine = getFullName(user) || getEmail(user) || getPhone(user) || '';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: tabBarHeight + 16 }}>
        <Heading level="h2">{t('account.title')}</Heading>

        {/* Identity card — tap to edit profile */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Edit your profile"
          onPress={() => router.push('/profile')}
          className="flex-row items-center gap-3 rounded-card bg-brand-primary p-5"
          style={({ pressed }) => (pressed ? { opacity: 0.9 } : undefined)}
        >
          <View className="h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-white/20">
            {avatarKey ? (
              <Image
                source={{ uri: resolveAvatarUrl(avatarKey) }}
                style={{ width: 56, height: 56 }}
                contentFit="cover"
                alt="Your profile photo"
              />
            ) : (
              <Body className="text-[22px] font-bold text-white">
                {firstName.charAt(0).toUpperCase()}
              </Body>
            )}
          </View>
          <View className="flex-1">
            <Heading level="h3" className="text-white">
              {firstName}
            </Heading>
            <Caption className="text-white/80" numberOfLines={1}>
              {contactLine}
            </Caption>
            <View className="mt-1.5 flex-row items-center gap-1">
              <User size={12} color={colors.white} strokeWidth={2.2} />
              <Caption className="text-white/90">Tap to edit your profile</Caption>
            </View>
          </View>
          <ChevronRight size={20} color={colors.white} strokeWidth={2} />
        </Pressable>

        {/* Language switcher (E1) */}
        <View className="flex-row items-center justify-between rounded-card border border-card-border bg-card-bg px-4 py-3">
          <Body className="font-medium">{t('account.language')}</Body>
          <View className="flex-row gap-1 rounded-pill bg-card-border p-1">
            {(['en', 'am'] as const).map((l) => (
              <Pressable
                key={l}
                accessibilityRole="button"
                accessibilityState={{ selected: locale === l }}
                onPress={() => setLocale(l)}
                className={cn('rounded-pill px-3 py-1.5', locale === l && 'bg-card-bg')}
                style={
                  locale === l
                    ? { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, elevation: 1 }
                    : undefined
                }
              >
                <Caption className={cn('font-semibold', locale === l ? 'text-ink' : 'text-ink-muted')}>
                  {l === 'en' ? t('common.english') : t('common.amharic')}
                </Caption>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Appearance switcher (H3) */}
        <View className="flex-row items-center justify-between rounded-card border border-card-border bg-card-bg px-4 py-3">
          <Body className="font-medium">{t('account.appearance')}</Body>
          <View className="flex-row gap-1 rounded-pill bg-card-border p-1">
            {(
              [
                { key: 'system', icon: Smartphone, label: t('account.themeAuto') },
                { key: 'light', icon: Sun, label: t('account.themeLight') },
                { key: 'dark', icon: Moon, label: t('account.themeDark') },
              ] as const
            ).map(({ key, icon: Icon, label }) => {
              const active = preference === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setPreference(key)}
                  className={cn('flex-row items-center gap-1 rounded-pill px-2.5 py-1.5', active && 'bg-card-bg')}
                  style={
                    active
                      ? { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, elevation: 1 }
                      : undefined
                  }
                >
                  <Icon size={14} color={active ? colors.ink.DEFAULT : colors.ink.muted} strokeWidth={2} />
                  <Caption className={cn('font-semibold', active ? 'text-ink' : 'text-ink-muted')}>
                    {label}
                  </Caption>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Settings list */}
        <View className="overflow-hidden rounded-card">
          {items.map((item, i) => (
            <MenuRow key={item.label} item={item} first={i === 0} last={i === items.length - 1} />
          ))}
        </View>

        <Caption className="text-center">Gezalink · v0.1.0</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
