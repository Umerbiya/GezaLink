import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  BadgeCheck,
  Bell,
  BellRing,
  Bookmark,
  Building2,
  ChevronRight,
  CalendarDays,
  CircleDollarSign,
  FileText,
  Receipt,
  ReceiptText,
  WalletCards,
  Home,
  CircleHelp,
  Info,
  LogOut,
  Moon,
  Phone,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User,
} from 'lucide-react-native';
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { billingRecordsOpen, plansOpen } from '@/lib/app-flags';
import { cn } from '@/lib/cn';
import { getEmail, getFirstName, getFullName, getPhone } from '@/lib/user';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useNotifications } from '@/providers/notifications-provider';
import { useFlag, useFlags } from '@/providers/remote-config-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { useTheme } from '@/providers/theme-provider';
import { getMyAvatarUrl, resolveAvatarUrl } from '@/services/api/media-upload';
import { fetchMyOrders } from '@/services/api/orders-repo';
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
  const { user, signOut } = useAuth();
  const { searches } = useSavedSearches();
  const { unreadCount } = useNotifications();
  const { t, locale, setLocale } = useTranslation();
  // Submitting an ID or a licence waits for the moderators' queue (`v2_verification`); the phone gate does not.
  const verificationOn = useFlag('v2_verification');
  const offersOn = useFlag('v2_offers');
  const viewingsOn = useFlag('v2_viewings');
  const plansOn = plansOpen(useFlags());
  // Orders and Invoices: on sale, or the member already has an order (the web's rule, `billing_records`).
  const [orderCount, setOrderCount] = useState(0);
  const recordsOn = billingRecordsOpen(useFlags(), orderCount);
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

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let active = true;
      fetchMyOrders()
        .then((orders) => {
          if (active) setOrderCount(orders.length);
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [user]),
  );

  const confirmSignOut = () => {
    Alert.alert(t('account.signOut'), t('account.signOutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('account.signOut'), style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  const items: MenuItem[] = [
    {
      icon: Home,
      label: t('account.myListings'),
      hint: t('account.myListingsHint'),
      onPress: () => router.push('/my-listings'),
    },
    ...(verificationOn
      ? [
          {
            icon: BadgeCheck,
            label: t('account.verification'),
            hint: t('account.verificationHint'),
            onPress: () => router.push('/verification'),
          } as MenuItem,
        ]
      : []),
    ...(offersOn
      ? [
          {
            icon: CircleDollarSign,
            label: t('offer.title'),
            hint: t('offer.subtitle.made'),
            onPress: () => router.push('/offers'),
          } as MenuItem,
        ]
      : []),
    ...(viewingsOn
      ? [
          {
            icon: CalendarDays,
            label: t('viewing.title'),
            hint: t('viewing.subtitle.made'),
            onPress: () => router.push('/viewings'),
          } as MenuItem,
        ]
      : []),
    {
      icon: Building2,
      label: t('account.agency'),
      hint: t('account.agencyHint'),
      onPress: () => router.push('/become-agency'),
    },
    ...(plansOn
      ? [
          {
            icon: WalletCards,
            label: t('account.plan'),
            hint: t('account.planHint'),
            onPress: () => router.push('/plan'),
          } as MenuItem,
        ]
      : []),
    ...(recordsOn
      ? [
          {
            icon: ReceiptText,
            label: t('account.orders'),
            hint: t('account.ordersHint'),
            onPress: () => router.push('/orders'),
          } as MenuItem,
          {
            icon: Receipt,
            label: t('account.invoices'),
            hint: t('account.invoicesHint'),
            onPress: () => router.push('/invoices'),
          } as MenuItem,
        ]
      : []),
    {
      icon: Bookmark,
      label: t('account.savedSearches'),
      hint: searches.length > 0 ? t('account.savedSearchesCount', { count: searches.length }) : t('account.savedSearchesHint'),
      onPress: () => router.push('/saved-searches'),
    },
    {
      icon: Bell,
      label: t('account.notifications'),
      hint: unreadCount > 0 ? t('account.notificationsUnread', { count: unreadCount }) : t('account.notificationsHint'),
      onPress: () => router.push('/notifications'),
    },
    {
      icon: BellRing,
      label: t('account.notificationSettings'),
      hint: t('account.notificationSettingsHint'),
      onPress: () => router.push('/notification-settings'),
    },
    {
      icon: Phone,
      label: t('contactPrefs.entry'),
      hint: t('contactPrefs.entryHint'),
      onPress: () => router.push('/contact-settings'),
    },
    {
      icon: CircleHelp,
      label: t('account.help'),
      hint: t('account.helpHint'),
      onPress: () => {
        Linking.openURL(`${appConfig.supportWebsite}/${locale}/help`).catch(() => Alert.alert(t('about.linkError')));
      },
    },
    { icon: ShieldCheck, label: t('about.privacyPolicy'), onPress: () => router.push('/legal') },
    {
      icon: FileText,
      label: t('about.termsConditions'),
      onPress: () => router.push({ pathname: '/legal', params: { tab: 'terms' } }),
    },
    { icon: Info, label: t('about.title'), onPress: () => router.push('/about') },
    { icon: LogOut, label: t('account.signOut'), danger: true, onPress: confirmSignOut },
    {
      icon: Trash2,
      label: t('account.deleteAccount'),
      hint: t('account.deleteAccountHint'),
      danger: true,
      onPress: () => router.push('/account-delete'),
    },
  ];

  // Someone with only a phone number has no name to greet, so the card says whose account it is.
  const firstName = getFullName(user) || getEmail(user) ? getFirstName(user) : t('account.noName');
  const contactLine = getFullName(user) || getEmail(user) || getPhone(user) || '';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: tabBarHeight + 16 }}>
        <Heading level="h2">{t('account.title')}</Heading>

        {/* Identity card — tap to edit profile */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('account.editProfile')}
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
                alt={t('account.photo')}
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
              <Caption className="text-white/90">{t('account.tapToEdit')}</Caption>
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
