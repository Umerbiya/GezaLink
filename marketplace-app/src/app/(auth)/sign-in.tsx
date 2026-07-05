import { useRouter } from 'expo-router';
import { Mail, Phone, User } from 'lucide-react-native';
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
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { CANCELLED, useAuth, type OtpChannel } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

function SegmentButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn('flex-1 items-center rounded-[10px] py-2.5', active && 'bg-card-bg')}
      style={active ? { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 } : undefined}
    >
      <Body className={cn('text-[14px] font-semibold', active ? 'text-ink' : 'text-ink-muted')}>
        {label}
      </Body>
    </Pressable>
  );
}

export default function SignInScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { sendPhoneOtp, sendEmailOtp, signInWithGoogle } = useAuth();
  const [channel, setChannel] = useState<OtpChannel>('sms');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const nameValid = name.trim().length >= 2;
  const contactValid =
    nameValid && (channel === 'sms' ? isValidEthiopianPhone(phone) : isValidEmail(email));
  const busy = loading || googleLoading;

  const handleSend = async () => {
    setError(undefined);
    const contact = channel === 'sms' ? phone : email;
    const fullName = name.trim();

    if (!nameValid) {
      setError('Enter your full name.');
      return;
    }
    if (channel === 'sms' && !isValidEthiopianPhone(phone)) {
      setError('Enter a valid Ethiopian phone number.');
      return;
    }
    if (channel === 'email' && !isValidEmail(email)) {
      setError('Enter a valid email address.');
      return;
    }

    trackEvent({ name: 'sign_in_started', channel });
    setLoading(true);
    const result =
      channel === 'sms' ? await sendPhoneOtp(phone, fullName) : await sendEmailOtp(email, fullName);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    router.push({ pathname: '/verify-otp', params: { channel, contact, name: fullName } });
  };

  const handleGoogle = async () => {
    setError(undefined);
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    // Success flips the auth guard → the root layout redirects to the app.
    // A user-dismissed browser reports CANCELLED, which we silently ignore.
    if (result.error && result.error !== CANCELLED) setError(result.error);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24, gap: 24 }}
          >
            <View className="gap-2">
              <Caption className="uppercase tracking-widest text-brand-primary">Gezalink</Caption>
              <Heading level="h1">Welcome</Heading>
              <Body muted>Sign in or create your account to browse homes, save favorites, and connect with agents.</Body>
            </View>

            <InputField
              label="Full name"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
              error={error === 'Enter your full name.' ? error : undefined}
              leftIcon={<User size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {/* Channel toggle */}
            <View className="flex-row gap-1 rounded-field bg-card-border p-1">
              <SegmentButton label="Phone" active={channel === 'sms'} onPress={() => setChannel('sms')} />
              <SegmentButton label="Email" active={channel === 'email'} onPress={() => setChannel('email')} />
            </View>

            {channel === 'sms' ? (
              <InputField
                label="Phone number"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                textContentType="telephoneNumber"
                autoComplete="tel"
                error={error && error !== 'Enter your full name.' && channel === 'sms' ? error : undefined}
                leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
              />
            ) : (
              <InputField
                label="Email address"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                textContentType="emailAddress"
                autoComplete="email"
                error={error && error !== 'Enter your full name.' && channel === 'email' ? error : undefined}
                leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
              />
            )}

            <Button
              label={loading ? 'Sending code…' : 'Send code'}
              size="lg"
              loading={loading}
              disabled={!contactValid || busy}
              onPress={handleSend}
            />

            {channel === 'email' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/forgot-password')}
                hitSlop={8}
                className="items-center"
              >
                <Caption className="text-brand-primary">Forgot password?</Caption>
              </Pressable>
            ) : null}

            {/* Divider */}
            <View className="flex-row items-center gap-3">
              <View className="h-px flex-1 bg-card-border" />
              <Caption>or</Caption>
              <View className="h-px flex-1 bg-card-border" />
            </View>

            <GoogleButton loading={googleLoading} disabled={busy} onPress={handleGoogle} />

            <Caption className="text-center leading-[17px]">
              {channel === 'sms'
                ? "We'll text a one-time code to your Ethiopian number."
                : "We'll email you a one-time code."}
            </Caption>
          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
