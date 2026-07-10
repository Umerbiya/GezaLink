import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Body, Caption } from '@/components/ui/typography';
import { isValidEthiopianPhone, toE164 } from '@/lib/phone';
import { supabase } from '@/lib/supabase';

type Step = 'phone' | 'code' | 'password';

export default function ForgotPassword() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const sendCode = async () => {
    setError(undefined);
    setLoading(true);
    const { error: e } = await supabase.auth.signInWithOtp({ phone: toE164(phone), options: { shouldCreateUser: false } });
    setLoading(false);
    if (e) return setError(e.message);
    setStep('code');
  };

  const verifyCode = async () => {
    setError(undefined);
    setLoading(true);
    const { error: e } = await supabase.auth.verifyOtp({ phone: toE164(phone), token: code.trim(), type: 'sms' });
    setLoading(false);
    if (e) return setError('Incorrect or expired code.');
    setStep('password');
  };

  const setNewPassword = async () => {
    setError(undefined);
    setLoading(true);
    const { error: e } = await supabase.auth.updateUser({
      password,
      data: { must_change_password: false },
    });
    setLoading(false);
    if (e) return setError(e.message);
    router.replace('/(tabs)');
  };

  return (
    <Screen edges="none">
      <Header title="Reset Password" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ padding: 24, gap: 20 }} keyboardShouldPersistTaps="handled">
          {step === 'phone' ? (
            <>
              <Body muted>Enter your registered phone number and we&apos;ll send a verification code.</Body>
              <Input label="Phone Number" required value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="09xx xxx xxx" />
              {error ? <Caption className="text-danger">{error}</Caption> : null}
              <Button label="Send Code" size="lg" loading={loading} disabled={!isValidEthiopianPhone(phone)} onPress={sendCode} />
            </>
          ) : step === 'code' ? (
            <>
              <Body muted>Enter the 6-digit code sent to {phone}.</Body>
              <Input label="Verification Code" required value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="______" />
              {error ? <Caption className="text-danger">{error}</Caption> : null}
              <Button label="Verify" size="lg" loading={loading} disabled={code.trim().length !== 6} onPress={verifyCode} />
            </>
          ) : (
            <>
              <Body muted>Choose a new password (minimum 6 characters).</Body>
              <Input label="New Password" required value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
              {error ? <Caption className="text-danger">{error}</Caption> : null}
              <Button label="Set Password" size="lg" loading={loading} disabled={password.length < 6} onPress={setNewPassword} />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
