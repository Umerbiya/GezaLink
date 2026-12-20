import { useRouter } from 'expo-router';
import { ArrowLeft, Info, Mail, Phone, User } from 'lucide-react-native';
import { useState } from 'react';
import { Keyboard, Pressable, TouchableWithoutFeedback, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleButton } from '@/components/auth/google-button';
import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isValidEmail } from '@/lib/identifier';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { CANCELLED, useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const MIN_PASSWORD = 8;

type Method = 'phone' | 'email';

type FieldErrorKey = 'fullName' | 'phone' | 'email' | 'password' | null;

export default function SignUpScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { signUp, signInWithGoogle } = useAuth();
  const [method, setMethod] = useState<Method>('phone');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrorKey, setFieldErrorKey] = useState<FieldErrorKey>(null);
  const [serverError, setServerError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const nameValid = name.trim().length >= 2;
  const phoneValid = isValidEthiopianPhone(phone);
  const foreignPhone = phone.trim().length > 0 && !phoneValid;
  const emailValid = isValidEmail(email);
  const passwordValid = password.length >= MIN_PASSWORD;
  const contactValid = method === 'phone' ? phoneValid : emailValid;
  const canSubmit = nameValid && contactValid && passwordValid;
  const busy = loading || googleLoading;

  const handleSignUp = async () => {
    setFieldErrorKey(null);
    setServerError(undefined);
    if (!nameValid) return setFieldErrorKey('fullName');
    if (method === 'phone' && !phoneValid) return setFieldErrorKey('phone');
    if (method === 'email' && !emailValid) return setFieldErrorKey('email');
    if (!passwordValid) return setFieldErrorKey('password');

    trackEvent({ name: 'sign_up_started' });
    setLoading(true);
    const fullName = name.trim();
    const contact = method === 'phone' ? phone : email.trim().toLowerCase();
    const result = await signUp(
      method === 'phone'
        ? { method, phone, password, fullName }
        : { method, email: contact, password, fullName },
    );
    setLoading(false);

    if (result.error) {
      setServerError(result.error);
      return;
    }
    if (result.needsVerification) {
      // Confirm ownership of the number or address before the account goes live.
      router.push({
        pathname: '/verify-otp',
        params: { mode: 'signup', contact, name: fullName },
      });
    }
    // Otherwise a session was returned immediately → the root guard swaps to app.
  };

  const handleGoogle = async () => {
    setFieldErrorKey(null);
    setServerError(undefined);
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    if (result.error && result.error !== CANCELLED) setServerError(result.error);
  };

  const fieldError = (key: FieldErrorKey, message: string) => (fieldErrorKey === key ? message : undefined);

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center px-4 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.secondary} strokeWidth={2} />}
        />
      </View>

      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <FormScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24, gap: 18 }}
        >
            <View className="gap-2">
              <Heading level="h1">{t('auth.signUp.title')}</Heading>
              <Body muted>{t(method === 'phone' ? 'auth.signUp.subtitle' : 'auth.signUp.subtitleEmail')}</Body>
            </View>

            <View className="flex-row gap-1 rounded-field bg-card-border/60 p-1">
              {(['phone', 'email'] as const).map((key) => {
                const active = method === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setMethod(key);
                      setFieldErrorKey(null);
                      setServerError(undefined);
                    }}
                    className={cn('flex-1 items-center rounded-field py-2.5', active ? 'bg-card-bg shadow-sm' : '')}
                  >
                    <Caption className={cn('text-[13px] font-semibold', active ? 'text-brand-primary' : 'text-ink-secondary')}>
                      {t(key === 'phone' ? 'auth.signUp.methodPhone' : 'auth.signUp.methodEmail')}
                    </Caption>
                  </Pressable>
                );
              })}
            </View>

            <InputField
              label={t('common.fullName')}
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
              error={fieldError('fullName', t('auth.errors.fullNameRequired'))}
              leftIcon={<User size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {method === 'phone' ? (
              <>
              <InputField
                label={t('common.phoneNumber')}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                textContentType="telephoneNumber"
                autoComplete="tel"
                error={fieldError('phone', t('auth.errors.invalidPhone'))}
                leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
              />

              {foreignPhone ? (
                <View className="-mt-1 flex-row items-start gap-2 rounded-field bg-brand-light/60 p-3">
                  <Info size={16} color={colors.brand.primary} strokeWidth={2} style={{ marginTop: 1 }} />
                  <Caption className="flex-1 leading-[17px] text-ink-secondary">
                    {t('auth.signUp.foreignPhoneHint')}
                  </Caption>
                </View>
              ) : null}
              </>
            ) : (
              <InputField
                label={t('common.email')}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                textContentType="emailAddress"
                autoComplete="email"
                error={fieldError('email', t('auth.errors.invalidEmail'))}
                leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
              />
            )}

            <PasswordField
              value={password}
              onChangeText={setPassword}
              autoComplete="new-password"
              textContentType="newPassword"
              error={fieldError('password', t('auth.errors.passwordTooShort', { min: MIN_PASSWORD }))}
            />
            <Caption className="-mt-2 ml-1 text-ink-muted">
              {t('auth.signUp.minChars', { min: MIN_PASSWORD })}
            </Caption>

            {serverError ? <Caption className="text-danger">{serverError}</Caption> : null}

            <Button
              label={loading ? t('auth.signUp.submitting') : t('common.createAccount')}
              size="lg"
              loading={loading}
              disabled={!canSubmit || busy}
              onPress={handleSignUp}
            />

            {/* Divider */}
            <View className="flex-row items-center gap-3">
              <View className="h-px flex-1 bg-card-border" />
              <Caption>{t('common.or')}</Caption>
              <View className="h-px flex-1 bg-card-border" />
            </View>

            <GoogleButton loading={googleLoading} disabled={busy} onPress={handleGoogle} />

            <View className="flex-row items-center justify-center gap-1 pt-1">
              <Caption>{t('auth.signUp.alreadyHaveAccount')}</Caption>
              <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={8}>
                <Caption className="font-semibold text-brand-primary">{t('common.signIn')}</Caption>
              </Pressable>
            </View>
        </FormScrollView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}
