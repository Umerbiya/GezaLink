import { useRouter } from 'expo-router';
import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Select } from '@/components/ui/select';
import { ApplyStepper } from '@/components/apply-stepper';
import { useApplyForm } from './_layout';

const EXPERIENCE = [
  { value: 'lt1', label: 'Less than 1 year' },
  { value: '1-2', label: '1–2 years' },
  { value: '3-5', label: '3–5 years' },
  { value: '6-10', label: '6–10 years' },
  { value: '10+', label: '10+ years' },
];

export default function ApplyProfessional() {
  const router = useRouter();
  const { form, update } = useApplyForm();

  const canNext = !!form.years_experience && form.national_id_number.trim().length >= 4;

  return (
    <Screen edges="none">
      <Header title="Apply to Become a Broker" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
          <ApplyStepper step={2} label="Professional" />

          <Input
            label="Company / Agency Name"
            hint="Leave blank if independent"
            value={form.company_name}
            onChangeText={(v) => update({ company_name: v })}
            autoCapitalize="words"
          />

          <Select
            label="Years of Experience"
            required
            placeholder="Select"
            value={form.years_experience || null}
            options={EXPERIENCE}
            onChange={(v) => update({ years_experience: v })}
          />

          <Input
            label="National ID Number"
            required
            value={form.national_id_number}
            onChangeText={(v) => update({ national_id_number: v })}
          />

          <Input
            label="Business License No."
            hint="If applicable"
            value={form.business_license_no}
            onChangeText={(v) => update({ business_license_no: v })}
          />

          <Button label="Next" size="lg" disabled={!canNext} onPress={() => router.push('/apply/documents')} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
