import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useAuth, type OtpChannel } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const CODE_LENGTH = 6;

export default function VerifyScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ channel: string; contact: string }>();
  const channel: OtpChannel = params.channel === 'email' ? 'email' : 'sms';
  const contact = typeof params.contact === 'string' ? params.contact : '';

  const { verifyOtp, sendPhoneOtp, sendEmailOtp } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState(false);

  const handleVerify = async () => {
    setError(undefined);
    if (code.length < 4) {
      setError('Enter the code we sent you.');
      return;
    }
    setLoading(true);
    const result = await verifyOtp(channel, contact, code.trim());
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    // Session is set via onAuthStateChange. Dismiss just the two auth screens
    // (sign-in + verify) so the user returns to wherever they launched sign-in
    // from (a listing, a tab, …) instead of jumping to the root (B2 / §2.6.5).
    if (router.canDismiss()) {
      router.dismiss(2);
    } else {
      router.replace('/');
    }
  };

  const handleResend = async () => {
    setError(undefined);
    const result = channel === 'sms' ? await sendPhoneOtp(contact) : await sendEmailOtp(contact);
    if (result.error) {
      setError(result.error);
      return;
    }
    setResent(true);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="flex-row items-center px-4 pt-2">
          <IconButton
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />}
          />
        </View>

        <View className="flex-1 gap-6 px-6 pt-6">
          <View className="gap-2">
            <Heading level="h1">Enter code</Heading>
            <Body muted>
              We sent a {CODE_LENGTH}-digit code to{'\n'}
              <Body className="font-semibold">{contact}</Body>
            </Body>
          </View>

          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, CODE_LENGTH))}
            keyboardType="number-pad"
            autoFocus
            maxLength={CODE_LENGTH}
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            placeholder="––––––"
            placeholderTextColor={colors.ink.muted}
            style={{
              borderWidth: 1,
              borderColor: error ? colors.danger : colors.card.border,
              backgroundColor: colors.card.bg,
              borderRadius: 14,
              paddingVertical: 16,
              textAlign: 'center',
              fontSize: 28,
              letterSpacing: 12,
              color: colors.ink.DEFAULT,
              fontWeight: '700',
            }}
          />

          {error ? <Caption className="text-danger">{error}</Caption> : null}

          <Button
            label={loading ? 'Verifying…' : 'Verify & continue'}
            size="lg"
            loading={loading}
            disabled={code.length < 4}
            onPress={handleVerify}
          />

          <Pressable onPress={handleResend} className="items-center py-2">
            <Caption className={resent ? 'text-ink-muted' : 'text-brand-primary'}>
              {resent ? 'Code re-sent' : 'Resend code'}
            </Caption>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
