import { useFocusEffect, useRouter } from 'expo-router';
import { Lock } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption, Heading } from '@/components/ui/typography';
import type { MessageKey } from '@/i18n/messages';
import { cn } from '@/lib/cn';
import { notificationErrorMessage } from '@/lib/notification-errors';
import { groupCells, withCell } from '@/lib/notification-prefs';
import { useTranslation } from '@/providers/locale-provider';
import {
  fetchNotificationPreferences,
  saveNotificationLocale,
  saveNotificationPreference,
  type NotificationLocale,
  type NotificationPreferences,
} from '@/services/api/notification-prefs-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const LOCALES: { code: NotificationLocale; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'am', label: 'አማርኛ' },
];

/**
 * The preference centre (S5.5, spec `engagement.md` §5): the language the notices are written in, and a card per category with one switch per
 * channel that exists for it. Billing and security are drawn on and disabled (the server refuses to turn them off anyway); marketing is off until
 * chosen. Each switch saves on its own and is rolled back, with the reason, when the server refuses.
 */
export default function NotificationSettingsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPrefs(await fetchNotificationPreferences());
      setError(undefined);
    } catch (err) {
      setError(notificationErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // Read again whenever the screen is shown, so a change made on the web is what the switches say.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(
    () => () => {
      if (flash.current) clearTimeout(flash.current);
    },
    [],
  );

  const groups = useMemo(() => (prefs ? groupCells(prefs.cells) : []), [prefs]);

  const done = () => {
    setSaved(true);
    if (flash.current) clearTimeout(flash.current);
    flash.current = setTimeout(() => setSaved(false), 2500);
  };

  const toggle = async (category: string, channel: string, enabled: boolean) => {
    if (!prefs) return;
    const before = prefs;
    setError(undefined);
    setSaved(false);
    setPrefs({ ...prefs, cells: withCell(prefs.cells, category, channel, enabled) });
    setBusy(true);
    try {
      await saveNotificationPreference({ category: category as never, channel: channel as never, enabled });
      done();
    } catch (err) {
      setPrefs(before);
      setError(notificationErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const chooseLocale = async (locale: NotificationLocale) => {
    if (!prefs || prefs.locale === locale) return;
    const before = prefs;
    setError(undefined);
    setSaved(false);
    setPrefs({ ...prefs, locale });
    setBusy(true);
    try {
      await saveNotificationLocale(locale);
      done();
    } catch (err) {
      setPrefs(before);
      setError(notificationErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('notifPrefs.title')} subtitle={t('notifPrefs.subtitle')} onBack={() => router.back()} />

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : !prefs ? (
        <View className="flex-1 items-center justify-center gap-4 p-6">
          <Caption className="text-center text-danger">{error}</Caption>
          <Button label={t('notifPrefs.retry')} onPress={() => void load()} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 16 }}
        >
          <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
            <Heading level="h3">{t('notifPrefs.languageTitle')}</Heading>
            <Caption>{t('notifPrefs.languageHint')}</Caption>
            <View className="flex-row gap-2 pt-1" accessibilityRole="radiogroup">
              {LOCALES.map(({ code, label }) => {
                const on = prefs.locale === code;
                return (
                  <Pressable
                    key={code}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on, disabled: busy }}
                    disabled={busy}
                    onPress={() => void chooseLocale(code)}
                    className={cn('h-11 flex-1 items-center justify-center rounded-pill border', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
                  >
                    <Body className={cn('font-medium', on && 'text-brand-primary')}>{label}</Body>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-1">
            <Heading level="h3">{t('notifPrefs.matrixTitle')}</Heading>
            <Caption>{t('notifPrefs.lockedRule')}</Caption>
          </View>

          {groups.map((g) => {
            const title = t(`notifPrefs.category.${g.category}.title` as MessageKey);
            return (
              <View key={g.category} className="rounded-card border border-card-border bg-card-bg">
                <View className="gap-0.5 border-b border-card-border p-4">
                  <View className="flex-row items-center gap-2">
                    <Body className="text-[15px] font-semibold">{title}</Body>
                    {g.locked ? (
                      <View className="flex-row items-center gap-1">
                        <Lock size={13} color={colors.ink.muted} strokeWidth={2} />
                        <Caption>{t('notifPrefs.alwaysOn')}</Caption>
                      </View>
                    ) : null}
                  </View>
                  <Caption>{t(`notifPrefs.category.${g.category}.hint` as MessageKey)}</Caption>
                  {g.offByDefault ? <Caption>{t('notifPrefs.offByDefault')}</Caption> : null}
                </View>
                {g.cells.map((cell, i) => {
                  const channel = t(`notifPrefs.channel.${cell.channel}` as MessageKey);
                  return (
                    <View key={cell.channel} className={cn('flex-row items-center justify-between px-4 py-3', i > 0 && 'border-t border-card-border')}>
                      <Body className="text-[15px]">{channel}</Body>
                      <Switch
                        value={cell.enabled}
                        disabled={cell.locked || busy}
                        onValueChange={(v) => void toggle(cell.category, cell.channel, v)}
                        accessibilityLabel={t('notifPrefs.switchLabel', { category: title, channel })}
                        trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                        thumbColor={colors.white}
                      />
                    </View>
                  );
                })}
              </View>
            );
          })}

          <View accessibilityLiveRegion="polite" className="min-h-5">
            {saved ? <Caption>{t('notifPrefs.saved')}</Caption> : null}
            {error ? <Caption className="text-danger">{error}</Caption> : null}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
