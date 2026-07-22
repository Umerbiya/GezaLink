import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OtpInput } from '@/components/auth/otp-input';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatEthiopianPhone } from '@/lib/phone';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

type Mode = 'signup' | 'recovery';

export default function VerifyOtpScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ mode?: string; contact: string; name?: string }>();
  const mode: Mode = params.mode === 'recovery' ? 'recovery' : 'signup';
  const contact = typeof params.contact === 'string' ? params.contact : '';
  const name = typeof params.name === 'string' ? params.name : '';

  const { verifyPhoneOtp, sendPhoneOtp, updateProfile, setRecoveryPending } = useAuth();
  const [code, setCode] = useState('');
  const [codeIncomplete, setCodeIncomplete] = useState(false);
  const [serverError, setServerError] = useState<string | undefined>();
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
      setCodeIncomplete(false);
      setServerError(undefined);
      if (value.length < CODE_LENGTH) {
        setCodeIncomplete(true);
        return;
      }
      setLoading(true);
      // For recovery, flag the router BEFORE the session lands so the root layout
      // sends the (now-authenticated) user to /reset-password rather than the tabs.
      if (mode === 'recovery') setRecoveryPending(true);

      const result = await verifyPhoneOtp(contact, value);
      if (result.error) {
        if (mode === 'recovery') setRecoveryPending(false);
        setLoading(false);
        setServerError(result.error);
        setCode('');
        return;
      }
      // Signup: backfill the full name captured at registration (harmless if the
      // metadata already carries it). Recovery: nothing to write.
      if (mode === 'signup' && name) await updateProfile({ fullName: name });
      setLoading(false);
      // Session is established via onAuthStateChange; the root guard swaps groups
      // (→ tabs for signup, → reset-password for recovery) — no manual nav here.
    },
    [contact, mode, name, setRecoveryPending, updateProfile, verifyPhoneOtp],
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
    setServerError(undefined);
    const result = await sendPhoneOtp(contact, false);
    if (result.error) {
      setServerError(result.error);
      return;
    }
    setCountdown(RESEND_SECONDS);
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

        <View className="flex-1 gap-6 px-6 pt-6">
          <View className="gap-2">
            <Heading level="h1">
              {mode === 'recovery' ? t('auth.otp.titleRecovery') : t('auth.otp.titleSignup')}
            </Heading>
            <Body muted>
              {t('auth.otp.sentCode', { count: CODE_LENGTH })}{'\n'}
              <Body className="font-semibold">{formatEthiopianPhone(contact)}</Body>
            </Body>
          </View>

          <OtpInput
            value={code}
            onChangeText={(next) => {
              setCode(next);
              if (next.length < CODE_LENGTH) submittedFor.current = null;
            }}
            length={CODE_LENGTH}
            error={codeIncomplete || !!serverError}
            onComplete={handleComplete}
          />

          {codeIncomplete ? (
            <Caption className="text-danger">{t('auth.errors.codeRequired')}</Caption>
          ) : serverError ? (
            <Caption className="text-danger">{serverError}</Caption>
          ) : null}

          <Button
            label={
              loading
                ? t('auth.otp.verifying')
                : mode === 'recovery'
                  ? t('auth.otp.verifyContinue')
                  : t('auth.otp.confirmCreate')
            }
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
              {countdown > 0 ? t('auth.otp.resendIn', { count: countdown }) : t('auth.otp.resend')}
            </Caption>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
