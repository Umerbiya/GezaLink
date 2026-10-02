import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Keyboard, TouchableWithoutFeedback, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const MIN_LENGTH = 8;

/**
 * Set a new password. Reached after a recovery SMS OTP has been verified — at
 * which point `verifyPhoneOtp` has already minted a session (via a short-lived
 * temp password, see `auth-service.ts`), so this screen lives in the
 * authenticated stack (not the `(auth)` group). `recoveryPending` is what routed
 * the user here; we clear it once the password is set (or the user continues).
 */
export default function ResetPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { updatePassword, setRecoveryPending } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [serverError, setServerError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const tooShort = password.length > 0 && password.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit = password.length >= MIN_LENGTH && confirm === password && !loading;

  const handleSubmit = async () => {
    setServerError(undefined);
    if (password.length < MIN_LENGTH) return;
    if (password !== confirm) return;
    setLoading(true);
    const result = await updatePassword(password);
    setLoading(false);
    if (result.error) {
      setServerError(result.error);
      return;
    }
    setDone(true);
  };

  const finish = () => {
    setRecoveryPending(false);
    router.replace('/(tabs)');
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 20, paddingHorizontal: 24, paddingTop: 64 }}>
            {done ? (
              <View className="gap-4">
                <ShieldCheck size={40} color={colors.brand.primary} strokeWidth={1.8} />
                <Heading level="h1">{t('auth.resetPassword.doneTitle')}</Heading>
                <Body muted>{t('auth.resetPassword.doneBody')}</Body>
                <Button label={t('common.continue')} size="lg" onPress={finish} />
              </View>
            ) : (
              <>
                <View className="gap-2">
                  <Heading level="h1">{t('auth.resetPassword.title')}</Heading>
                  <Body muted>{t('auth.resetPassword.subtitle')}</Body>
                </View>

                <PasswordField
                  label={t('auth.resetPassword.newPassword')}
                  value={password}
                  onChangeText={setPassword}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  error={tooShort ? t('auth.signUp.minChars', { min: MIN_LENGTH }) : undefined}
                />

                <PasswordField
                  label={t('auth.resetPassword.confirmPassword')}
                  value={confirm}
                  onChangeText={setConfirm}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  error={mismatch ? t('auth.errors.passwordsMismatch') : undefined}
                />

                {serverError && !tooShort && !mismatch ? (
                  <Caption className="text-danger">{serverError}</Caption>
                ) : null}

                <Button
                  label={loading ? t('auth.resetPassword.updating') : t('auth.resetPassword.update')}
                  size="lg"
                  loading={loading}
                  disabled={!canSubmit}
                  onPress={handleSubmit}
                />
              </>
            )}
        </FormScrollView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}
