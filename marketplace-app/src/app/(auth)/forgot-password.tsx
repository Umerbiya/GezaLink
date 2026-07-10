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
import { useThemeColors } from '@/theme/use-theme-colors';

export default function ForgotPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { sendPhoneOtp } = useAuth();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  const phoneValid = isValidEthiopianPhone(phone);
  const foreignPhone = phone.trim().length > 0 && !phoneValid;

  const handleSend = async () => {
    setError(undefined);
    if (!phoneValid) {
      setError('Enter a valid Ethiopian phone number.');
      return;
    }
    trackEvent({ name: 'password_reset_requested' });
    setLoading(true);
    // shouldCreateUser:false — never mint an account from the reset screen.
    const result = await sendPhoneOtp(phone, false);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    router.push({ pathname: '/verify-otp', params: { mode: 'recovery', contact: phone } });
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View className="flex-row items-center px-4 pt-2">
          <IconButton
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />}
          />
        </View>

        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View className="flex-1 gap-5 px-6 pt-6">
            <View className="gap-2">
              <Heading level="h1">Forgot password</Heading>
              <Body muted>
                Enter the phone number linked to your account. We’ll text you a code to verify it,
                then you can set a new password.
              </Body>
            </View>

            <InputField
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              error={error}
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {foreignPhone ? (
              <View className="-mt-1 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                <Caption className="flex-1 leading-[17px] text-ink-secondary">
                  Only Ethiopian (+251) numbers can reset by SMS. If you signed up with Google, just
                  continue with Google from the sign-in screen.
                </Caption>
              </View>
            ) : null}

            <Button
              label={loading ? 'Sending code…' : 'Send code'}
              size="lg"
              loading={loading}
              disabled={!phoneValid || loading}
              onPress={handleSend}
            />

            <Caption className="text-center leading-[17px]">
              Signed up with Google? You don’t have a password — just continue with Google on the
              sign-in screen.
            </Caption>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
