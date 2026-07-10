import { useRouter } from 'expo-router';
import { Info, Phone } from 'lucide-react-native';
import { useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleButton } from '@/components/auth/google-button';
import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { CANCELLED, useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function SignInScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { signIn, signInWithGoogle } = useAuth();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const phoneValid = isValidEthiopianPhone(phone);
  // A typed-but-invalid number is very likely a foreign SIM → steer to Google.
  const foreignPhone = phone.trim().length > 0 && !phoneValid;
  const canSubmit = phoneValid && password.length > 0;
  const busy = loading || googleLoading;

  const handleSignIn = async () => {
    setError(undefined);
    if (!phoneValid) {
      setError('Enter a valid Ethiopian phone number.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    trackEvent({ name: 'sign_in_started', method: 'password' });
    setLoading(true);
    const result = await signIn(phone, password);
    setLoading(false);
    // Success flips the auth guard → the root layout redirects into the app.
    if (result.error) setError(result.error);
  };

  const handleGoogle = async () => {
    setError(undefined);
    trackEvent({ name: 'sign_in_started', method: 'google' });
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    // A user-dismissed browser reports CANCELLED, which we silently ignore.
    if (result.error && result.error !== CANCELLED) setError(result.error);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24, gap: 20 }}
          >
            <View className="gap-2">
              <Caption className="uppercase tracking-widest text-brand-primary">Gezalink</Caption>
              <Heading level="h1">Welcome back</Heading>
              <Body muted>Sign in with your phone number and password to browse homes, save favorites, and connect with agents.</Body>
            </View>

            <InputField
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              error={error === 'Enter a valid Ethiopian phone number.' ? error : undefined}
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {foreignPhone ? (
              <View className="-mt-2 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                <Caption className="flex-1 leading-[17px] text-ink-secondary">
                  Phone sign-in works only with Ethiopian (+251) numbers. No Ethiopian SIM card?
                  Continue with Google below.
                </Caption>
              </View>
            ) : null}

            <PasswordField
              value={password}
              onChangeText={setPassword}
              autoComplete="current-password"
              textContentType="password"
              error={error === 'Enter your password.' ? error : undefined}
            />

            {error && error !== 'Enter a valid Ethiopian phone number.' && error !== 'Enter your password.' ? (
              <Caption className="text-danger">{error}</Caption>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/forgot-password')}
              hitSlop={8}
              className="items-end"
            >
              <Caption className="text-brand-primary">Forgot password?</Caption>
            </Pressable>

            <Button
              label={loading ? 'Signing in…' : 'Sign in'}
              size="lg"
              loading={loading}
              disabled={!canSubmit || busy}
              onPress={handleSignIn}
            />

            {/* Divider */}
            <View className="flex-row items-center gap-3">
              <View className="h-px flex-1 bg-card-border" />
              <Caption>or</Caption>
              <View className="h-px flex-1 bg-card-border" />
            </View>

            <GoogleButton loading={googleLoading} disabled={busy} onPress={handleGoogle} />

            <View className="flex-row items-center justify-center gap-1 pt-1">
              <Caption>New to Gezalink?</Caption>
              <Pressable accessibilityRole="button" onPress={() => router.push('/sign-up')} hitSlop={8}>
                <Caption className="font-semibold text-brand-primary">Create an account</Caption>
              </Pressable>
            </View>
          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
