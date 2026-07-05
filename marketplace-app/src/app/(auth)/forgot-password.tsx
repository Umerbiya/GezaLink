import { useRouter } from 'expo-router';
import { ArrowLeft, Mail, MailCheck } from 'lucide-react-native';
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
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export default function ForgotPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSend = async () => {
    setError(undefined);
    if (!isValidEmail(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    const result = await requestPasswordReset(email);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSent(true);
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
          <View className="flex-1 gap-6 px-6 pt-6">
            {sent ? (
              <View className="gap-4">
                <MailCheck size={40} color={colors.brand.primary} strokeWidth={1.8} />
                <Heading level="h1">Check your email</Heading>
                <Body muted>
                  If an account exists for{' '}
                  <Body className="font-semibold">{email.trim()}</Body>, we’ve sent a link to reset
                  your password. Open it on this device to continue.
                </Body>
                <Button label="Back to sign in" size="lg" onPress={() => router.back()} />
              </View>
            ) : (
              <>
                <View className="gap-2">
                  <Heading level="h1">Forgot password</Heading>
                  <Body muted>
                    Enter the email associated with your account and we’ll send you a reset link.
                  </Body>
                </View>

                <InputField
                  label="Email address"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  textContentType="emailAddress"
                  autoComplete="email"
                  error={error}
                  leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
                />

                <Button
                  label={loading ? 'Sending…' : 'Send reset link'}
                  size="lg"
                  loading={loading}
                  disabled={!isValidEmail(email) || loading}
                  onPress={handleSend}
                />

                <Caption className="text-center leading-[17px]">
                  Signed up with your phone number? Just sign in with a one-time code — no password
                  needed.
                </Caption>
              </>
            )}
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
