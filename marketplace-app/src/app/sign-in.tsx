import { useRouter } from 'expo-router';
import { Mail, Phone, X } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { useAuth, type OtpChannel } from '@/providers/auth-provider';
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
  const { sendPhoneOtp, sendEmailOtp } = useAuth();
  const [channel, setChannel] = useState<OtpChannel>('sms');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    setError(undefined);
    const contact = channel === 'sms' ? phone : email;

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
    const result = channel === 'sms' ? await sendPhoneOtp(phone) : await sendEmailOtp(email);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    router.push({ pathname: '/verify', params: { channel, contact } });
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="flex-row items-center justify-end px-4 pt-2">
          <IconButton
            accessibilityLabel="Close"
            onPress={() => router.back()}
            icon={<X size={22} color={colors.ink.secondary} strokeWidth={2} />}
          />
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24, gap: 24 }}
        >
          <View className="gap-2">
            <Caption className="uppercase tracking-widest text-brand-primary">KirayLink</Caption>
            <Heading level="h1">Welcome</Heading>
            <Body muted>Sign in or create an account to track applications and sync favorites.</Body>
          </View>

          {/* Channel toggle */}
          <View className="flex-row gap-1 rounded-field bg-card-border p-1">
            <SegmentButton label="Phone" active={channel === 'sms'} onPress={() => setChannel('sms')} />
            <SegmentButton
              label="Email"
              active={channel === 'email'}
              onPress={() => setChannel('email')}
            />
          </View>

          {channel === 'sms' ? (
            <InputField
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
            />
          ) : (
            <InputField
              label="Email address"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
            />
          )}

          {error ? <Caption className="text-danger">{error}</Caption> : null}

          <Button
            label={loading ? 'Sending code…' : 'Send code'}
            size="lg"
            loading={loading}
            disabled={channel === 'sms' ? !isValidEthiopianPhone(phone) : !isValidEmail(email)}
            onPress={handleSend}
          />

          <Caption className="text-center leading-[17px]">
            {channel === 'sms'
              ? "We'll text a one-time code to your Ethiopian number."
              : "We'll email you a one-time code."}
          </Caption>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
