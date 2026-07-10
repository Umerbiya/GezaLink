import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const MIN_LENGTH = 8;

/**
 * Set a new password. Reached after a recovery SMS OTP has been verified — at
 * which point Supabase has already minted a session, so this screen lives in the
 * authenticated stack (not the `(auth)` group). `recoveryPending` is what routed
 * the user here; we clear it once the password is set (or the user continues).
 */
export default function ResetPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { updatePassword, setRecoveryPending } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const tooShort = password.length > 0 && password.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit = password.length >= MIN_LENGTH && confirm === password && !loading;

  const handleSubmit = async () => {
    setError(undefined);
    if (password.length < MIN_LENGTH) {
      setError(`Password must be at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    const result = await updatePassword(password);
    setLoading(false);
    if (result.error) {
      setError(result.error);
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
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View className="flex-1 gap-5 px-6 pt-16">
            {done ? (
              <View className="gap-4">
                <ShieldCheck size={40} color={colors.brand.primary} strokeWidth={1.8} />
                <Heading level="h1">Password updated</Heading>
                <Body muted>Your password has been changed. You’re all set.</Body>
                <Button label="Continue" size="lg" onPress={finish} />
              </View>
            ) : (
              <>
                <View className="gap-2">
                  <Heading level="h1">Set a new password</Heading>
                  <Body muted>Choose a strong password you don’t use elsewhere.</Body>
                </View>

                <PasswordField
                  label="New password"
                  value={password}
                  onChangeText={setPassword}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  error={tooShort ? `At least ${MIN_LENGTH} characters.` : undefined}
                />

                <PasswordField
                  label="Confirm password"
                  value={confirm}
                  onChangeText={setConfirm}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  error={mismatch ? 'Passwords do not match.' : undefined}
                />

                {error && !tooShort && !mismatch ? (
                  <Caption className="text-danger">{error}</Caption>
                ) : null}

                <Button
                  label={loading ? 'Updating…' : 'Update password'}
                  size="lg"
                  loading={loading}
                  disabled={!canSubmit}
                  onPress={handleSubmit}
                />
              </>
            )}
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
