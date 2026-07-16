import { useRouter } from 'expo-router';
import { Building2, Eye, EyeOff } from 'lucide-react-native';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { isValidEthiopianPhone } from '@/lib/phone';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function Login() {
  const router = useRouter();
  const colors = useThemeColors();
  const { signIn } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Brokers use their phone; SubCity Admins use the email their portal account
  // was created with. Accept either.
  const isEmail = identifier.includes('@');
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim());
  const canSubmit =
    (isEmail ? validEmail : isValidEthiopianPhone(identifier)) && password.length >= 6;

  const handleLogin = async () => {
    setError(undefined);
    setLoading(true);
    const res = await signIn(identifier, password);
    setLoading(false);
    if (!res.ok) setError(res.error);
    // On success the NavigationGate routes to Dashboard / status / password change.
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View className="mb-10 items-center gap-3">
            <View className="h-20 w-20 items-center justify-center rounded-[24px] bg-brand-primary">
              <Building2 size={38} color={colors.white} strokeWidth={2} />
            </View>
            <Heading level="h1">GezaLink Partner</Heading>
            <Caption className="text-center">Sign in to manage your listings, deals, and showings.</Caption>
          </View>

          <View className="gap-4">
            <Input
              label="Phone or Email"
              required
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType={isEmail ? 'email-address' : 'phone-pad'}
              placeholder="09xx xxx xxx  ·  admin@email.com"
              autoCapitalize="none"
              autoComplete="off"
            />
            <Input
              label="Password"
              required
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!show}
              placeholder="••••••••"
              autoCapitalize="none"
              className="pr-12"
            />
            <View className="-mt-3 flex-row justify-end">
              <Pressable onPress={() => setShow((s) => !s)} className="flex-row items-center gap-1 py-1">
                {show ? (
                  <EyeOff size={14} color={colors.ink.muted} strokeWidth={2} />
                ) : (
                  <Eye size={14} color={colors.ink.muted} strokeWidth={2} />
                )}
                <Caption>{show ? 'Hide' : 'Show'} password</Caption>
              </Pressable>
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button label="Log In" size="lg" loading={loading} disabled={!canSubmit} onPress={handleLogin} />

            <Pressable className="items-center py-1" onPress={() => router.push('/(auth)/forgot-password')}>
              <Caption className="text-brand-dark">Forgot Password?</Caption>
            </Pressable>
          </View>

          <View className="mt-10 gap-3 border-t border-card-border pt-6">
            <Body muted className="text-center">
              Want to join as a broker?
            </Body>
            <Button
              label="Apply to Become a Broker"
              variant="secondary"
              onPress={() => router.push('/apply')}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
