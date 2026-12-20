import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OtpInput } from '@/components/auth/otp-input';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { isEmailContact } from '@/lib/identifier';
import { formatEthiopianPhone } from '@/lib/phone';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

/**
 * `signup` and `recovery` run signed out (the `(auth)` group); `phone` is the lister's gate (S3.6): a signed-in user proving the
 * number they will post from. Same screen, same code box, same resend clock; only what "verify" calls differs.
 */
export type OtpMode = 'signup' | 'recovery' | 'phone';

export function VerifyOtpView({
  mode,
  contact,
  name = '',
  onDone,
}: {
  mode: OtpMode;
  contact: string;
  name?: string;
  /** Called once a `phone` code is confirmed. The other modes end through the root layout's session guard instead. */
  onDone?: () => void;
}) {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const isEmail = isEmailContact(contact);

  const { verifyOtp, sendOtp, sendMyPhoneOtp, verifyMyPhoneOtp, updateProfile, setRecoveryPending } = useAuth();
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

  // Guard against double-submit when both autofill-complete and the button fire.
  const submittedFor = useRef<string | null>(null);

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

      if (mode === 'phone') {
        const confirmed = await verifyMyPhoneOtp(contact, value);
        setLoading(false);
        if (confirmed.error) {
          setServerError(confirmed.error);
          setCode('');
          submittedFor.current = null;
          return;
        }
        onDone?.();
        return;
      }

      const result = await verifyOtp(contact, value);
      if (result.error) {
        if (mode === 'recovery') setRecoveryPending(false);
        setLoading(false);
        setServerError(result.error);
        setCode('');
        return;
      }
      // Phone signup: backfill the full name captured at registration. An email signup's name is written by the service (only when
      // the account is new). Recovery: nothing to write.
      if (mode === 'signup' && name && !isEmail) await updateProfile({ fullName: name });
      setLoading(false);
      // Session is established via onAuthStateChange; the root guard swaps groups
      // (→ tabs for signup, → reset-password for recovery) — no manual nav here.
    },
    [contact, isEmail, mode, name, onDone, setRecoveryPending, updateProfile, verifyMyPhoneOtp, verifyOtp],
  );
  const handleComplete = (value: string) => {
    if (submittedFor.current === value) return;
    submittedFor.current = value;
    void submit(value);
  };

  const handleResend = async () => {
    if (countdown > 0) return;
    setServerError(undefined);
    const result = mode === 'phone' ? await sendMyPhoneOtp(contact) : await sendOtp(contact);
    if (result.error) {
      setServerError(result.error);
      return;
    }
    setCountdown(RESEND_SECONDS);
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

      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 24, paddingHorizontal: 24, paddingTop: 24 }}>
          <View className="gap-2">
            <Heading level="h1">
              {mode === 'recovery'
                ? t('auth.otp.titleRecovery')
                : mode === 'phone'
                  ? t('auth.otp.titlePhone')
                  : isEmail
                    ? t('auth.otp.titleSignupEmail')
                    : t('auth.otp.titleSignup')}
            </Heading>
            <Body muted>
              {t('auth.otp.sentCode', { count: CODE_LENGTH })}{'\n'}
              <Body className="font-semibold">{isEmail ? contact : formatEthiopianPhone(contact)}</Body>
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
                  : mode === 'phone'
                    ? t('auth.otp.confirmPhone')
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
      </FormScrollView>
    </SafeAreaView>
  );
}
