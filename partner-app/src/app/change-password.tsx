import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function ChangePassword() {
  const colors = useThemeColors();
  const router = useRouter();
  const { broker, mustChangePassword, clearMustChangePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const valid = password.length >= 6 && password === confirm;

  const submit = async () => {
    setError(undefined);
    setLoading(true);
    const { error: e } = await supabase.auth.updateUser({
      password,
      data: { must_change_password: false },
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
              hint={confirm.length === 0 && password.length > 0 && password.length < 6 ? 'Use at least 6 characters.' : undefined}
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
