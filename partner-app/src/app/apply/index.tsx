import { useRouter } from 'expo-router';
import { BadgeCheck } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Select, type SelectOption } from '@/components/ui/select';
import { Body, Caption } from '@/components/ui/typography';
import { isValidEthiopianPhone, toE164 } from '@/lib/phone';
import { authClient } from '@/lib/auth-client';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { getMyLastApplication, listPublicSubCities } from '@/services/applications';
import { ApplyStepper } from '@/components/apply-stepper';
import { useApplyForm } from './_layout';

export default function ApplyPersonal() {
  const router = useRouter();
  const colors = useThemeColors();
  const { form, update } = useApplyForm();
  const { session, broker } = useAuth();
  const [subcities, setSubcities] = useState<SelectOption[]>([]);
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    void listPublicSubCities().then((r) => {
      if (r.data) setSubcities(r.data.map((s) => ({ value: s.id, label: s.city_name ? `${s.name} — ${s.city_name}` : s.name })));
    });
  }, []);

  // A re-applying broker is already authenticated: restore their last application
  // (all 3 steps) and skip OTP so they don't re-enter professional info or
  // re-upload documents (pr-broker Part 4).
  useEffect(() => {
    if (!session || form.phone_verified) return;
    void (async () => {
      const res = await getMyLastApplication();
      const prev = res.data;
      update({
        phone_verified: true,
        phone: form.phone || prev?.phone || broker?.phone || '',
        full_name: form.full_name || prev?.full_name || broker?.full_name || '',
        email: form.email || prev?.email || broker?.email || '',
        subcity_id: form.subcity_id || prev?.subcity_id || '',
        company_name: form.company_name || prev?.company_name || '',
        years_experience: form.years_experience || prev?.years_experience || '',
        national_id_number: form.national_id_number || prev?.national_id_number || '',
        business_license_no: form.business_license_no || prev?.business_license_no || '',
        national_id_url: form.national_id_url || prev?.national_id_url || '',
        profile_photo_url: form.profile_photo_url || prev?.profile_photo_url || '',
        business_license_url: form.business_license_url || prev?.business_license_url || '',
        additional_doc_urls:
          form.additional_doc_urls.length > 0
            ? form.additional_doc_urls
            : prev?.additional_doc_urls ?? [],
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const sendOtp = async () => {
    setError(undefined);
    setBusy(true);
    const { error: e } = await authClient.phoneNumber.sendOtp({ phoneNumber: toE164(form.phone) });
    setBusy(false);
    if (e) return setError(e.message);
    setOtpSent(true);
  };

  // `signUpOnVerification` (configured server-side in `packages/auth/src/index.ts`)
  // means this single call both verifies the code AND creates + signs in a new
  // account when the phone has no existing user — the same "OTP that also signs
  // you up" behavior `signInWithOtp({ shouldCreateUser: true })` gave before.
  const verifyOtp = async () => {
    setError(undefined);
    setBusy(true);
    const { error: e } = await authClient.phoneNumber.verify({
      phoneNumber: toE164(form.phone),
      code: code.trim(),
    });
    setBusy(false);
    if (e) return setError('Incorrect or expired code.');
    update({ phone_verified: true });
  };

  const canNext =
    form.full_name.trim().length > 1 &&
    isValidEthiopianPhone(form.phone) &&
    form.phone_verified &&
    !!form.subcity_id;

  return (
    <Screen edges="none">
      <Header title="Apply to Become a Broker" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
          <ApplyStepper step={1} label="Personal Info" />

          <Input label="Full Name" required value={form.full_name} onChangeText={(v) => update({ full_name: v })} autoCapitalize="words" />

          <View className="gap-2">
            <Input
              label="Phone Number"
              required
              value={form.phone}
              onChangeText={(v) => update({ phone: v, phone_verified: false })}
              editable={!form.phone_verified}
              keyboardType="phone-pad"
              placeholder="09xx xxx xxx"
            />
            {form.phone_verified ? (
              <View className="flex-row items-center gap-1.5">
                <BadgeCheck size={14} color={colors.success} strokeWidth={2} />
                <Caption className="text-success">Phone verified</Caption>
              </View>
            ) : otpSent ? (
              <View className="gap-2">
                <Input label="Verification Code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="______" />
                <Button label="Verify Code" variant="secondary" loading={busy} disabled={code.trim().length !== 6} onPress={verifyOtp} />
              </View>
            ) : (
              <Button label="Verify Phone" variant="secondary" loading={busy} disabled={!isValidEthiopianPhone(form.phone)} onPress={sendOtp} />
            )}
          </View>

          <Input label="Email Address" value={form.email} onChangeText={(v) => update({ email: v })} keyboardType="email-address" autoCapitalize="none" />

          <Select
            label="SubCity of Operation"
            required
            placeholder="Select SubCity"
            value={form.subcity_id || null}
            options={subcities}
            onChange={(v) => update({ subcity_id: v })}
          />

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {!form.phone_verified ? (
            <Body muted className="text-[12px]">
              We verify your phone with a one-time code before your application is submitted.
            </Body>
          ) : null}

          <Button label="Next" size="lg" disabled={!canNext} onPress={() => router.push('/apply/professional')} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
