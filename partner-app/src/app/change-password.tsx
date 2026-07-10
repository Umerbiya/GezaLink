import { ShieldCheck } from 'lucide-react-native';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function ChangePassword() {
  const colors = useThemeColors();
  const { clearMustChangePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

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
    await clearMustChangePassword();
    setLoading(false);
    // NavigationGate routes to the Dashboard now that the flag is cleared.
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View className="mb-8 items-center gap-3">
            <View className="h-16 w-16 items-center justify-center rounded-[20px] bg-brand-tint">
              <ShieldCheck size={30} color={colors.brand.primary} strokeWidth={2} />
            </View>
            <Heading level="h2">Set Your Password</Heading>
            <Body muted className="text-center">
              For your security, please replace the temporary password you received via SMS.
            </Body>
          </View>

          <View className="gap-4">
            <Input label="New Password" required value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
            <Input
              label="Confirm New Password"
              required
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              autoCapitalize="none"
              error={confirm.length > 0 && confirm !== password ? 'Passwords do not match.' : undefined}
            />
            {error ? <Caption className="text-danger">{error}</Caption> : null}
            <Button label="Set Password" size="lg" loading={loading} disabled={!valid} onPress={submit} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
