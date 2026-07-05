import { useRouter } from 'expo-router';
import { ArrowLeft, Eye, EyeOff, Lock } from 'lucide-react-native';
import { useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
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

const MIN_LENGTH = 8;

export default function ResetPasswordScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { updatePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reveal, setReveal] = useState(false);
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
    // On success the user has a live session; the root guard will route to the
    // app. We still show a confirmation in case the guard hasn't swapped yet.
    setDone(true);
  };

  const eye = (
    <Pressable accessibilityRole="button" accessibilityLabel={reveal ? 'Hide password' : 'Show password'} onPress={() => setReveal((r) => !r)} hitSlop={8}>
      {reveal ? (
        <EyeOff size={18} color={colors.ink.muted} strokeWidth={2} />
      ) : (
        <Eye size={18} color={colors.ink.muted} strokeWidth={2} />
      )}
    </Pressable>
  );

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
            {done ? (
              <View className="gap-4">
                <Heading level="h1">Password updated</Heading>
                <Body muted>Your password has been changed. You can now use it to sign in.</Body>
                <Button label="Continue" size="lg" onPress={() => router.replace('/sign-in')} />
              </View>
            ) : (
              <>
                <View className="gap-2">
                  <Heading level="h1">Set a new password</Heading>
                  <Body muted>Choose a strong password you don’t use elsewhere.</Body>
                </View>

                <InputField
                  label="New password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!reveal}
                  autoCapitalize="none"
                  textContentType="newPassword"
                  error={tooShort ? `At least ${MIN_LENGTH} characters.` : undefined}
                  leftIcon={<Lock size={18} color={colors.ink.muted} strokeWidth={2} />}
                  rightIcon={eye}
                />

                <InputField
                  label="Confirm password"
                  value={confirm}
                  onChangeText={setConfirm}
                  secureTextEntry={!reveal}
                  autoCapitalize="none"
                  textContentType="newPassword"
                  error={mismatch ? 'Passwords do not match.' : undefined}
                  leftIcon={<Lock size={18} color={colors.ink.muted} strokeWidth={2} />}
                />

                {error ? <Caption className="text-danger">{error}</Caption> : null}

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
