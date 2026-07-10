import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { Body, Caption } from '@/components/ui/typography';
import { PhotoStrip, UploadField } from '@/components/upload-field';
import { submitBrokerApplication } from '@/services/applications';
import { useAuth } from '@/providers/auth-provider';
import { ApplyStepper } from '@/components/apply-stepper';
import { useApplyForm } from './_layout';

export default function ApplyDocuments() {
  const router = useRouter();
  const { form, update } = useApplyForm();
  const { refreshContext } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const canSubmit = !!form.national_id_url && !!form.profile_photo_url;

  const submit = async () => {
    setError(undefined);
    setLoading(true);
    const res = await submitBrokerApplication({
      full_name: form.full_name,
      phone: form.phone,
      email: form.email,
      subcity_id: form.subcity_id,
      company_name: form.company_name,
      years_experience: form.years_experience,
      national_id_number: form.national_id_number,
      business_license_no: form.business_license_no,
      national_id_url: form.national_id_url,
      profile_photo_url: form.profile_photo_url,
      business_license_url: form.business_license_url,
      additional_doc_urls: form.additional_doc_urls,
    });
    setLoading(false);
    if (res.error || !res.data) return setError(res.error ?? 'Could not submit your application.');
    update({ reference: res.data.reference });
    await refreshContext();
    router.replace('/apply/success');
  };

  return (
    <Screen edges="none">
      <Header title="Apply to Become a Broker" />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} keyboardShouldPersistTaps="handled">
        <ApplyStepper step={3} label="Documents" />

        <UploadField
          label="National ID Photo"
          required
          folder="broker-applications/id"
          value={form.national_id_url}
          onChange={(k) => update({ national_id_url: k })}
        />
        <UploadField
          label="Profile Photo"
          required
          folder="broker-applications/photo"
          value={form.profile_photo_url}
          onChange={(k) => update({ profile_photo_url: k })}
        />
        <UploadField
          label="Business License (optional)"
          folder="broker-applications/license"
          value={form.business_license_url}
          onChange={(k) => update({ business_license_url: k })}
        />

        <View className="gap-2">
          <Caption className="font-medium text-ink-secondary">Additional Documents</Caption>
          <PhotoStrip
            folder="broker-applications/extra"
            value={form.additional_doc_urls}
            onChange={(keys) => update({ additional_doc_urls: keys })}
            max={5}
          />
        </View>

        {error ? <Caption className="text-danger">{error}</Caption> : null}
        <Body muted className="text-[12px]">
          Your documents are reviewed by the GezaLink team in your SubCity. You&apos;ll get an SMS once a
          decision is made.
        </Body>

        <Button label="Submit Application" size="lg" loading={loading} disabled={!canSubmit} onPress={submit} />
      </ScrollView>
    </Screen>
  );
}
