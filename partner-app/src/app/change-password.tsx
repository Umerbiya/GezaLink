import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { authClient } from '@/lib/auth-client';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function ChangePassword() {
  const colors = useThemeColors();
  const router = useRouter();
  const { broker, mustChangePassword, clearMustChangePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  // Better Auth's `changePassword` always requires the current password —
  // unlike Supabase's `updateUser`, which could set a new one from a live
  // session alone. That's a real API-contract difference, not a style choice,
  // so this field is new here (everything else about this screen is an
  // unchanged backend-call swap).
  const valid = currentPassword.length > 0 && password.length >= 8 && password === confirm;

  const submit = async () => {
    setError(undefined);
    setLoading(true);
    const { error: e } = await authClient.changePassword({
      currentPassword,
      newPassword: password,
      revokeOtherSessions: true,
    });
    if (e) {
      setLoading(false);
      return setError(e.message);
    }
    if (mustChangePassword) {
      await clearMustChangePassword();
      setLoading(false);
      router.replace(broker?.role === 'subcity_admin' ? '/(tabs)/schedule' : '/(tabs)');
      return;
    }
    setLoading(false);
    setCurrentPassword('');
    setPassword('');
    setConfirm('');
    setSaved(true);
  };

  return (
    <Screen edges={mustChangePassword ? 'top' : 'none'}>
      {mustChangePassword ? null : <Header title="Change Password" />}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          {mustChangePassword ? (
            <View className="mb-8 items-center gap-3">
              <View className="h-16 w-16 items-center justify-center rounded-[20px] bg-brand-tint">
                <ShieldCheck size={30} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <Heading level="h2">Set Your Password</Heading>
              <Body muted className="text-center">
                For your security, please replace the temporary password you received via SMS.
              </Body>
            </View>
          ) : null}

          <View className="gap-4">
            <Input
              label={mustChangePassword ? 'Temporary Password' : 'Current Password'}
              required
              value={currentPassword}
              onChangeText={(v) => {
                setCurrentPassword(v);
                setSaved(false);
              }}
              secureTextEntry
              autoCapitalize="none"
              textContentType="password"
              autoComplete="current-password"
            />
            <Input
              label="New Password"
              required
              value={password}
              onChangeText={(v) => {
                setPassword(v);
                setSaved(false);
              }}
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="password-new"
            />
            <Input
              label="Confirm New Password"
              required
              value={confirm}
              onChangeText={(v) => {
                setConfirm(v);
                setSaved(false);
              }}
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="password-new"
              error={confirm.length > 0 && confirm !== password ? 'Passwords do not match.' : undefined}
              hint={confirm.length === 0 && password.length > 0 && password.length < 8 ? 'Use at least 8 characters.' : undefined}
            />
            {error ? <Caption className="text-danger">{error}</Caption> : null}
            {saved ? <Caption className="text-brand-primary">Password updated successfully.</Caption> : null}
            <Button
              label={mustChangePassword ? 'Set Password' : 'Update Password'}
              size="lg"
              loading={loading}
              disabled={!valid}
              onPress={submit}
            />
            {mustChangePassword ? null : (
              <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
