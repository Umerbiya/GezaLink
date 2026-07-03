import { useRouter } from 'expo-router';
import {
  Bell,
  Bookmark,
  ChevronRight,
  ClipboardList,
  FileText,
  Info,
  LogOut,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User,
} from 'lucide-react-native';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useApplications } from '@/providers/applications-provider';
import { useAuth } from '@/providers/auth-provider';
import { useFavorites } from '@/providers/favorites-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useNotifications } from '@/providers/notifications-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { useTheme } from '@/providers/theme-provider';
import { clearGuestData } from '@/services/guest-storage';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';

interface MenuItem {
  icon: IconComponent;
  label: string;
  hint?: string;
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
        <Body className={cn('text-[15px] font-medium', item.danger && 'text-danger')}>
          {item.label}
        </Body>
        {item.hint ? <Caption className="mt-0.5">{item.hint}</Caption> : null}
      </View>
      <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
    </Pressable>
  );
}

export default function AccountScreen() {
  const router = useRouter();
  const { isAuthenticated, user, signOut } = useAuth();
  const { applications, clearApplications } = useApplications();
  const { searches, clearSearches } = useSavedSearches();
  const { unreadCount } = useNotifications();
  const { clearFavorites } = useFavorites();
  const { t, locale, setLocale } = useTranslation();
  const { preference, setPreference } = useTheme();
  const colors = useThemeColors();

  const notImplemented = (feature: string) =>
    Alert.alert(feature, 'This arrives in an upcoming phase.');

  const confirmClear = () => {
    Alert.alert('Clear saved info', 'Remove your saved contact details and favorites from this device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          clearFavorites();
          clearApplications();
          clearSearches();
          void clearGuestData();
          Alert.alert('Cleared', 'Your saved info has been removed from this device.');
        },
      },
    ]);
  };

  const confirmSignOut = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  const items: MenuItem[] = [
    {
      icon: ClipboardList,
      label: 'My applications',
      hint:
        applications.length > 0
          ? `${applications.length} tracked`
          : 'Track the status of your leads',
      onPress: () => router.push('/applications'),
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
    { icon: Info, label: 'About KirayLink', onPress: () => notImplemented('About KirayLink') },
    { icon: Trash2, label: 'Clear my saved info', danger: true, onPress: confirmClear },
  ];

  if (isAuthenticated) {
    items.push({ icon: LogOut, label: 'Sign out', danger: true, onPress: confirmSignOut });
  }

  const displayName = user?.email ?? user?.phone ?? '';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20 }}>
        <Heading level="h2">{t('account.title')}</Heading>

        {/* Identity card */}
        <View className="items-center gap-3 rounded-card border border-card-border bg-card-bg p-6">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <User size={30} color={colors.brand.primary} strokeWidth={2} />
          </View>

          {isAuthenticated ? (
            <>
              <View className="items-center gap-1">
                <Heading level="h3">Signed in</Heading>
                <Caption className="text-center">{displayName}</Caption>
              </View>
              <View className="flex-row items-center gap-1.5 rounded-pill bg-brand-tint px-3 py-1.5">
                <ShieldCheck size={14} color={colors.brand.primary} strokeWidth={2} />
                <Caption className="text-brand-dark">Cross-device sync enabled</Caption>
              </View>
            </>
          ) : (
            <>
              <View className="items-center gap-1">
                <Heading level="h3">You&apos;re browsing as a guest</Heading>
                <Caption className="text-center leading-[17px]">
                  Sign in to track applications, save favorites across devices, and auto-fill forms.
                </Caption>
              </View>
              <Button
                label="Sign in / Create account"
                fullWidth
                className="mt-1"
                onPress={() => router.push('/sign-in')}
              />
            </>
          )}
        </View>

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

        <Caption className="text-center">KirayLink · v0.1.0 (Phase 4 · Auth)</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
