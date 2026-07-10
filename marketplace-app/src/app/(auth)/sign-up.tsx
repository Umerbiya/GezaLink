import { useRouter } from 'expo-router';
import { ArrowLeft, Info, Mail, Phone, User } from 'lucide-react-native';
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
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { CANCELLED, useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const MIN_PASSWORD = 8;
const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export default function SignUpScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { signUp, signInWithGoogle } = useAuth();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const nameValid = name.trim().length >= 2;
  const phoneValid = isValidEthiopianPhone(phone);
  const foreignPhone = phone.trim().length > 0 && !phoneValid;
  const emailValid = email.trim().length === 0 || isValidEmail(email);
  const passwordValid = password.length >= MIN_PASSWORD;
  const canSubmit = nameValid && phoneValid && emailValid && passwordValid;
  const busy = loading || googleLoading;

  const handleSignUp = async () => {
    setError(undefined);
    if (!nameValid) return setError('Enter your full name.');
    if (!phoneValid) return setError('Enter a valid Ethiopian phone number.');
    if (!emailValid) return setError('Enter a valid email address, or leave it blank.');
    if (!passwordValid) return setError(`Password must be at least ${MIN_PASSWORD} characters.`);

    trackEvent({ name: 'sign_up_started' });
    setLoading(true);
    const result = await signUp({
      phone,
      password,
      fullName: name.trim(),
      email: email.trim() || undefined,
    });
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.needsVerification) {
      // Confirm ownership of the number before the account goes live.
      router.push({
        pathname: '/verify-otp',
        params: { mode: 'signup', contact: phone, name: name.trim() },
      });
    }
    // Otherwise a session was returned immediately → the root guard swaps to app.
  };

  const handleGoogle = async () => {
    setError(undefined);
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    if (result.error && result.error !== CANCELLED) setError(result.error);
  };

  const fieldError = (match: string) => (error === match ? error : undefined);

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
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24, gap: 18 }}
          >
            <View className="gap-2">
              <Heading level="h1">Create your account</Heading>
              <Body muted>Sign up with your Ethiopian phone number. We’ll text a code to confirm it.</Body>
            </View>

            <InputField
              label="Full name"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
              error={fieldError('Enter your full name.')}
              leftIcon={<User size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            <InputField
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              error={fieldError('Enter a valid Ethiopian phone number.')}
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {foreignPhone ? (
              <View className="-mt-1 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                <Caption className="flex-1 leading-[17px] text-ink-secondary">
                  Phone sign-up is available only for Ethiopian (+251) numbers. If you don’t have an
                  Ethiopian SIM card, please continue with Google instead.
                </Caption>
              </View>
            ) : null}

            <InputField
              label="Email (optional)"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              textContentType="emailAddress"
              autoComplete="email"
              error={fieldError('Enter a valid email address, or leave it blank.')}
              leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            <PasswordField
              value={password}
              onChangeText={setPassword}
              autoComplete="new-password"
              textContentType="newPassword"
              error={fieldError(`Password must be at least ${MIN_PASSWORD} characters.`)}
            />
            <Caption className="-mt-2 ml-1 text-ink-muted">At least {MIN_PASSWORD} characters.</Caption>

            {error &&
            error !== 'Enter your full name.' &&
            error !== 'Enter a valid Ethiopian phone number.' &&
            error !== 'Enter a valid email address, or leave it blank.' &&
            error !== `Password must be at least ${MIN_PASSWORD} characters.` ? (
              <Caption className="text-danger">{error}</Caption>
            ) : null}

            <Button
              label={loading ? 'Creating account…' : 'Create account'}
              size="lg"
              loading={loading}
              disabled={!canSubmit || busy}
              onPress={handleSignUp}
            />

            {/* Divider */}
            <View className="flex-row items-center gap-3">
              <View className="h-px flex-1 bg-card-border" />
              <Caption>or</Caption>
              <View className="h-px flex-1 bg-card-border" />
            </View>

            <GoogleButton loading={googleLoading} disabled={busy} onPress={handleGoogle} />

            <View className="flex-row items-center justify-center gap-1 pt-1">
              <Caption>Already have an account?</Caption>
              <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={8}>
                <Caption className="font-semibold text-brand-primary">Sign in</Caption>
              </Pressable>
            </View>
          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
