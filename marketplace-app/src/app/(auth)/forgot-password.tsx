import { useRouter } from 'expo-router';
import { ArrowLeft, Info, Phone } from 'lucide-react-native';
import { useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function ForgotPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { sendPhoneOtp } = useAuth();
  const [phone, setPhone] = useState('');
  const [fieldError, setFieldError] = useState(false);
  const [serverError, setServerError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  const phoneValid = isValidEthiopianPhone(phone);
  const foreignPhone = phone.trim().length > 0 && !phoneValid;

  const handleSend = async () => {
    setFieldError(false);
    setServerError(undefined);
    if (!phoneValid) {
      setFieldError(true);
      return;
    }
    trackEvent({ name: 'password_reset_requested' });
    setLoading(true);
    // shouldCreateUser:false — never mint an account from the reset screen.
    const result = await sendPhoneOtp(phone, false);
    setLoading(false);
    if (result.error) {
      setServerError(result.error);
      return;
    }
    router.push({ pathname: '/verify-otp', params: { mode: 'recovery', contact: phone } });
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View className="flex-row items-center px-4 pt-2">
          <IconButton
            accessibilityLabel={t('common.goBack')}
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />}
          />
        </View>

        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View className="flex-1 gap-5 px-6 pt-6">
            <View className="gap-2">
              <Heading level="h1">{t('auth.forgotPassword.title')}</Heading>
              <Body muted>{t('auth.forgotPassword.subtitle')}</Body>
            </View>

            <InputField
              label={t('common.phoneNumber')}
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              error={fieldError ? t('auth.errors.invalidPhone') : serverError}
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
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
              disabled={!phoneValid || loading}
              onPress={handleSend}
            />

            <Caption className="text-center leading-[17px]">{t('auth.forgotPassword.googleHint')}</Caption>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
