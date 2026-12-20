import { useRouter } from 'expo-router';
import { Info, Mail, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Keyboard, Pressable, TouchableWithoutFeedback, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleButton } from '@/components/auth/google-button';
import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { detectIdentifier, isEmailContact } from '@/lib/identifier';
import { trackEvent } from '@/lib/telemetry';
import { CANCELLED, useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

type FieldError = 'invalidIdentifier' | 'passwordRequired' | null;

export default function SignInScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { signIn, signInWithGoogle } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [serverError, setServerError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const identifierValid = detectIdentifier(identifier) !== null;
  const typingEmail = isEmailContact(identifier);
  // A typed-but-invalid number is very likely a foreign SIM → steer to email or Google.
  const foreignPhone = identifier.trim().length > 0 && !typingEmail && !identifierValid;
  const canSubmit = identifierValid && password.length > 0;
  const busy = loading || googleLoading;

  const handleSignIn = async () => {
    setFieldError(null);
    setServerError(undefined);
    if (!identifierValid) {
      setFieldError('invalidIdentifier');
      return;
    }
    if (!password) {
      setFieldError('passwordRequired');
      return;
    }
    trackEvent({ name: 'sign_in_started', method: 'password' });
    setLoading(true);
    const result = await signIn(identifier, password);
    setLoading(false);
    // Success flips the auth guard → the root layout redirects into the app.
    if (result.error) setServerError(result.error);
  };

  const handleGoogle = async () => {
    setFieldError(null);
    setServerError(undefined);
    trackEvent({ name: 'sign_in_started', method: 'google' });
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    // A user-dismissed browser reports CANCELLED, which we silently ignore.
    if (result.error && result.error !== CANCELLED) setServerError(result.error);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <FormScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24, gap: 20 }}
        >
            <View className="gap-2">
              <Caption className="uppercase tracking-widest text-brand-primary">Gezalink</Caption>
              <Heading level="h1">{t('auth.signIn.title')}</Heading>
              <Body muted>{t('auth.signIn.subtitle')}</Body>
            </View>

            <InputField
              label={t('common.emailOrPhone')}
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="username"
              autoComplete="username"
              error={fieldError === 'invalidIdentifier' ? t('auth.errors.invalidIdentifier') : undefined}
              leftIcon={
                typingEmail ? (
                  <Mail size={18} color={colors.ink.muted} strokeWidth={2} />
                ) : (
                  <Phone size={18} color={colors.ink.muted} strokeWidth={2} />
                )
              }
            />

            {foreignPhone ? (
              <View className="-mt-2 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                <Caption className="flex-1 leading-[17px] text-ink-secondary">
                  {t('auth.signIn.foreignPhoneHint')}
                </Caption>
              </View>
            ) : null}

            <PasswordField
              label={t('common.password')}
              value={password}
              onChangeText={setPassword}
              autoComplete="current-password"
              textContentType="password"
              error={fieldError === 'passwordRequired' ? t('auth.errors.passwordRequired') : undefined}
            />

            {serverError ? <Caption className="text-danger">{serverError}</Caption> : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/forgot-password')}
              hitSlop={8}
              className="items-end"
            >
              <Caption className="text-brand-primary">{t('auth.signIn.forgotPassword')}</Caption>
            </Pressable>

            <Button
              label={loading ? t('auth.signIn.submitting') : t('common.signIn')}
              size="lg"
              loading={loading}
              disabled={!canSubmit || busy}
              onPress={handleSignIn}
            />

            {/* Divider */}
            <View className="flex-row items-center gap-3">
              <View className="h-px flex-1 bg-card-border" />
              <Caption>{t('common.or')}</Caption>
              <View className="h-px flex-1 bg-card-border" />
            </View>

            <GoogleButton loading={googleLoading} disabled={busy} onPress={handleGoogle} />

            <View className="flex-row items-center justify-center gap-1 pt-1">
              <Caption>{t('auth.signIn.newToGezalink')}</Caption>
              <Pressable accessibilityRole="button" onPress={() => router.push('/sign-up')} hitSlop={8}>
                <Caption className="font-semibold text-brand-primary">{t('common.createAccount')}</Caption>
              </Pressable>
            </View>
        </FormScrollView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}
