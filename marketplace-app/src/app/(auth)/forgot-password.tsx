import { useRouter } from 'expo-router';
import { ArrowLeft, Info, Mail, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Keyboard, TouchableWithoutFeedback, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { detectIdentifier, isEmailContact } from '@/lib/identifier';
import { trackEvent } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function ForgotPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { sendOtp } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [fieldError, setFieldError] = useState(false);
  const [serverError, setServerError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  const parsed = detectIdentifier(identifier);
  const typingEmail = isEmailContact(identifier);
  const foreignPhone = identifier.trim().length > 0 && !typingEmail && !parsed;

  const handleSend = async () => {
    setFieldError(false);
    setServerError(undefined);
    if (!parsed) {
      setFieldError(true);
      return;
    }
    trackEvent({ name: 'password_reset_requested' });
    setLoading(true);
    // The reset code never creates an account, and answers the same for an address nobody holds.
    const contact = parsed.kind === 'email' ? parsed.email : parsed.phone;
    const result = await sendOtp(contact);
    setLoading(false);
    if (result.error) {
      setServerError(result.error);
      return;
    }
    router.push({ pathname: '/verify-otp', params: { mode: 'recovery', contact } });
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center px-4 pt-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />}
        />
      </View>

      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 20, paddingHorizontal: 24, paddingTop: 24 }}>
            <View className="gap-2">
              <Heading level="h1">{t('auth.forgotPassword.title')}</Heading>
              <Body muted>{t('auth.forgotPassword.subtitle')}</Body>
            </View>

            <InputField
              label={t('common.emailOrPhone')}
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="username"
              autoComplete="username"
              error={fieldError ? t('auth.errors.invalidIdentifier') : serverError}
              leftIcon={
                typingEmail ? (
                  <Mail size={18} color={colors.ink.muted} strokeWidth={2} />
                ) : (
                  <Phone size={18} color={colors.ink.muted} strokeWidth={2} />
                )
              }
            />

            {foreignPhone ? (
              <View className="-mt-1 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                <Caption className="flex-1 leading-[17px] text-ink-secondary">
                  {t('auth.forgotPassword.foreignPhoneHint')}
                </Caption>
              </View>
            ) : null}

            <Button
              label={loading ? t('auth.forgotPassword.sendingCode') : t('auth.forgotPassword.sendCode')}
              size="lg"
              loading={loading}
              disabled={!parsed || loading}
              onPress={handleSend}
            />

            <Caption className="text-center leading-[17px]">{t('auth.forgotPassword.googleHint')}</Caption>
        </FormScrollView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}
