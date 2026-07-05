import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OtpInput } from '@/components/auth/otp-input';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useAuth, type OtpChannel } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

export default function VerifyOtpScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ channel: string; contact: string; name?: string }>();
  const channel: OtpChannel = params.channel === 'email' ? 'email' : 'sms';
  const contact = typeof params.contact === 'string' ? params.contact : '';
  const name = typeof params.name === 'string' ? params.name : '';

  const { verifyOtp, sendPhoneOtp, sendEmailOtp, updateProfile } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState(RESEND_SECONDS);

  // Resend countdown: tick down to 0, then enable "Resend".
  useEffect(() => {
    if (countdown <= 0) return;
    const id = setInterval(() => setCountdown((c) => (c <= 1 ? 0 : c - 1)), 1000);
    return () => clearInterval(id);
  }, [countdown]);

  const submit = useCallback(
    async (value: string) => {
      setError(undefined);
      if (value.length < CODE_LENGTH) {
        setError('Enter the 6-digit code we sent you.');
        return;
      }
      setLoading(true);
      const result = await verifyOtp(channel, contact, value);
      if (result.error) {
        setLoading(false);
        setError(result.error);
        setCode('');
        return;
      }
      // Backfill the full name captured on the sign-in screen. Harmless for a
      // returning account; guarantees the name exists for the contact-agent
      // autofill and the profile card even when metadata wasn't seeded at signup.
      if (name) await updateProfile({ fullName: name });
      setLoading(false);
      // Session is established via onAuthStateChange; the root guard swaps the
      // (auth) group for (tabs) automatically — no manual navigation needed.
    },
    [channel, contact, name, updateProfile, verifyOtp],
  );

  // Guard against double-submit when both autofill-complete and the button fire.
  const submittedFor = useRef<string | null>(null);
  const handleComplete = (value: string) => {
    if (submittedFor.current === value) return;
    submittedFor.current = value;
    void submit(value);
  };

  const handleResend = async () => {
    if (countdown > 0) return;
    setError(undefined);
    const result = channel === 'sms' ? await sendPhoneOtp(contact) : await sendEmailOtp(contact);
    if (result.error) {
      setError(result.error);
      return;
    }
    setCountdown(RESEND_SECONDS);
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

        <View className="flex-1 gap-6 px-6 pt-6">
          <View className="gap-2">
            <Heading level="h1">Enter code</Heading>
            <Body muted>
              We sent a {CODE_LENGTH}-digit code to{'\n'}
              <Body className="font-semibold">{contact}</Body>
            </Body>
          </View>

          <OtpInput
            value={code}
            onChangeText={(next) => {
              setCode(next);
              if (next.length < CODE_LENGTH) submittedFor.current = null;
            }}
            length={CODE_LENGTH}
            error={!!error}
            onComplete={handleComplete}
          />

          {error ? <Caption className="text-danger">{error}</Caption> : null}

          <Button
            label={loading ? 'Verifying…' : 'Verify & continue'}
            size="lg"
            loading={loading}
            disabled={code.length < CODE_LENGTH || loading}
            onPress={() => submit(code)}
          />

          <Pressable
            onPress={handleResend}
            disabled={countdown > 0}
            hitSlop={8}
            className="items-center py-2"
          >
            <Caption className={countdown > 0 ? 'text-ink-muted' : 'text-brand-primary'}>
              {countdown > 0 ? `Resend code in ${countdown}s` : 'Resend code'}
            </Caption>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
