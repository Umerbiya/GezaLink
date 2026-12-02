import { useRouter } from 'expo-router';
import { ArrowLeft, CheckCircle2, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { VerifyOtpView } from '@/components/auth/verify-otp-view';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Heading } from '@/components/ui/typography';
import { isValidEthiopianPhone } from '@/lib/phone';
import { getPhone } from '@/lib/user';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * The phone gate of the lister flow (S3.6, spec `listing-lifecycle.md` §3): a listing can be submitted only from a verified phone.
 * The signed-in user confirms the number, then the same code screen as sign-up (`VerifyOtpView`, here in `phone` mode) checks the
 * SMS code. Mounted in the app group because `(auth)` is closed to anyone who is signed in; the server records the approved
 * `phone` verification when the code passes, which is what the submit door and the Phone verified badge read.
 */
export default function VerifyPhoneScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { user, sendMyPhoneOtp } = useAuth();
  const [phone, setPhone] = useState(getPhone(user));
  const [stage, setStage] = useState<'number' | 'code' | 'done'>('number');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const send = async () => {
    setError(undefined);
    if (!isValidEthiopianPhone(phone)) {
      setError(t('phone.invalid'));
      return;
    }
    setSending(true);
    const result = await sendMyPhoneOtp(phone);
    setSending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setStage('code');
  };

  if (stage === 'code') {
    return <VerifyOtpView mode="phone" contact={phone} onDone={() => setStage('done')} />;
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center px-4 pt-2">
        <IconButton accessibilityLabel={t('common.goBack')} onPress={() => router.back()} icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />} />
      </View>
      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 24, paddingHorizontal: 24, paddingTop: 24 }}>
        {stage === 'done' ? (
          <View className="items-center gap-4 pt-12">
            <CheckCircle2 size={56} color={colors.brand.primary} strokeWidth={1.8} />
            <Heading level="h2" className="text-center">{t('phone.done')}</Heading>
            <Button label={t('phone.backToListing')} size="lg" fullWidth onPress={() => router.back()} />
          </View>
        ) : (
          <>
            <View className="gap-2">
              <Heading level="h1">{t('phone.title')}</Heading>
              <Body muted>{t('phone.body')}</Body>
            </View>
            <InputField
              label={t('common.phoneNumber')}
              value={phone}
              onChangeText={(v) => setPhone(v.replace(/[^\d+\s-]/g, ''))}
              keyboardType="phone-pad"
              autoComplete="tel"
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
              error={error}
            />
            <Button label={sending ? t('phone.sending') : t('phone.sendCode')} size="lg" loading={sending} disabled={sending} onPress={() => void send()} />
          </>
        )}
      </FormScrollView>
    </SafeAreaView>
  );
}
