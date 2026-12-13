import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import type { MessageKey } from '@/i18n/messages';
import { chatErrorMessage } from '@/lib/chat-errors';
import { CONTACT_CHANNELS, normalizeTelegramUsername } from '@/lib/contact';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { fetchContactPreferences, saveContactPreferences, type ContactChannel } from '@/services/api/contact-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Contact preferences: which of Call, WhatsApp and Telegram a seeker is offered after "Show contact" on this member's listings. Chat is always
 * on. The server enforces the rules (a verified phone for Call and WhatsApp, a username for Telegram); the screen says so early.
 */
export default function ContactSettingsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [channels, setChannels] = useState<ContactChannel[]>([]);
  const [username, setUsername] = useState('');
  const [phoneVerified, setPhoneVerified] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const prefs = await fetchContactPreferences();
      setChannels(prefs.channels);
      setUsername(prefs.telegram_username ?? '');
      setPhoneVerified(prefs.phone_verified);
      setLoaded(true);
      setError(undefined);
    } catch (err) {
      setError(chatErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const has = (c: ContactChannel) => channels.includes(c);
  const toggle = (c: ContactChannel, on: boolean) => {
    setSaved(false);
    setChannels((cur) => CONTACT_CHANNELS.filter((k) => (k === c ? on : cur.includes(k))) as ContactChannel[]);
  };
  const tgOk = !has('telegram') || normalizeTelegramUsername(username) !== null;
  const needsPhone = (has('phone') || has('whatsapp')) && !phoneVerified;

  const save = async () => {
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      const prefs = await saveContactPreferences(channels, username.trim() || null);
      setChannels(prefs.channels);
      setUsername(prefs.telegram_username ?? '');
      setSaved(true);
    } catch (err) {
      if (err && typeof err === 'object' && 'message' in err && String((err as { message: unknown }).message).trim() === 'phone_not_verified') {
        setError(t('contactPrefs.verifyPhone'));
      } else {
        setError(chatErrorMessage(err, t));
      }
    } finally {
      setBusy(false);
    }
  };

  const rows: ContactChannel[] = ['phone', 'whatsapp', 'telegram'];

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('contactPrefs.title')} subtitle={t('contactPrefs.subtitle')} onBack={() => router.back()} />
      {loading && !loaded ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : !loaded ? (
        <View className="flex-1 items-center justify-center gap-4 p-6">
          <Caption className="text-center text-danger">{error}</Caption>
          <Button label={t('contactPrefs.retry')} onPress={() => void load()} />
        </View>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 16 }}
        >
          <View className="overflow-hidden rounded-card border border-card-border bg-card-bg">
            {rows.map((c, i) => (
              <View key={c} className={cn('gap-2 px-4 py-3', i > 0 && 'border-t border-card-border')}>
                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-1">
                    <Body className="text-[15px]">{t(`contactPrefs.${c}` as MessageKey)}</Body>
                    <Caption>{t(`contactPrefs.${c}Hint` as MessageKey)}</Caption>
                  </View>
                  <Switch
                    value={has(c)}
                    disabled={busy}
                    onValueChange={(v) => toggle(c, v)}
                    accessibilityLabel={t(`contactPrefs.${c}` as MessageKey)}
                    trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                    thumbColor={colors.white}
                  />
                </View>
                {c === 'telegram' && has('telegram') ? (
                  <InputField
                    label={t('contactPrefs.username')}
                    value={username}
                    onChangeText={(v) => {
                      setUsername(v);
                      setSaved(false);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    error={tgOk ? undefined : t('chatError.telegram_username_invalid')}
                  />
                ) : null}
              </View>
            ))}
          </View>

          <Caption>{t('contactPrefs.chatAlways')}</Caption>
          {needsPhone ? (
            <View className="gap-2">
              <Caption className="text-danger">{t('contactPrefs.verifyPhone')}</Caption>
              <Button label={t('contactPrefs.verifyCta')} variant="secondary" onPress={() => router.push('/verify-phone')} />
            </View>
          ) : null}

          <Button label={t('contactPrefs.save')} disabled={busy || !tgOk} onPress={() => void save()} />
          <View accessibilityLiveRegion="polite" className="min-h-5">
            {saved ? <Caption>{t('contactPrefs.saved')}</Caption> : null}
            {error ? <Caption className="text-danger">{error}</Caption> : null}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
