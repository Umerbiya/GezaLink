import { useLocalSearchParams, useRouter } from 'expo-router';
import { Info } from 'lucide-react-native';
import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Select } from '@/components/ui/select';
import { Caption } from '@/components/ui/typography';
import { PhotoStrip } from '@/components/upload-field';
import { PAYMENT_METHODS } from '@/lib/labels';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { closeDeal } from '@/services/deals';
import type { DealClosureValues } from '@/types';

const EMPTY: DealClosureValues = {
  closing_price: '',
  contract_type: 'rental',
  buyer_name: '',
  buyer_phone: '',
  seller_name: '',
  seller_phone: '',
  payment_channel: 'bank_transfer',
  payment_reference: '',
  documents: [],
  remarks: '',
};

export default function CloseDeal() {
  const { leadId } = useLocalSearchParams<{ leadId: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const [form, setForm] = useState<DealClosureValues>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const set = (patch: Partial<DealClosureValues>) => setForm((f) => ({ ...f, ...patch }));

  const valid =
    Number(form.closing_price) > 0 &&
    form.buyer_name.trim().length > 1 &&
    form.buyer_phone.trim().length >= 9 &&
    form.seller_name.trim().length > 1 &&
    form.seller_phone.trim().length >= 9 &&
    form.payment_reference.trim().length > 0;

  const submit = async () => {
    setError(undefined);
    setSaving(true);
    const res = await closeDeal(leadId, form);
    setSaving(false);
    if (res.error) return setError(res.error);
    Alert.alert('Deal submitted', 'City Finance will verify and activate your commission.');
    router.replace('/(tabs)/deals?bucket=pending');
  };

  if (broker?.tier !== 'premium') {
    return (
      <Screen edges="none">
        <Header title="Close Deal" />
        <View className="flex-1 items-center justify-center px-8">
          <Caption className="text-center">Only Premium brokers can close deals.</Caption>
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges="none">
      <Header title="Close Deal" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
          <Card className="flex-row gap-2 bg-brand-tint">
            <Info size={18} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="flex-1 text-brand-dark">
              Enter only the factual transaction details. Commission is calculated automatically and is never
              entered here.
            </Caption>
          </Card>

          <Input label="Closing Price (ETB)" required value={form.closing_price} onChangeText={(v) => set({ closing_price: v.replace(/[^0-9.]/g, '') })} keyboardType="numeric" />

          <Select
            label="Contract Type"
            required
            value={form.contract_type}
            options={[
              { value: 'rental', label: 'Rental' },
              { value: 'sale', label: 'Sale' },
            ]}
            onChange={(v) => set({ contract_type: v as 'rental' | 'sale' })}
          />

          <Input label="Buyer / Tenant Name" required value={form.buyer_name} onChangeText={(v) => set({ buyer_name: v })} autoCapitalize="words" />
          <Input label="Buyer / Tenant Phone" required value={form.buyer_phone} onChangeText={(v) => set({ buyer_phone: v })} keyboardType="phone-pad" />
          <Input label="Seller / Owner Name" required value={form.seller_name} onChangeText={(v) => set({ seller_name: v })} autoCapitalize="words" />
          <Input label="Seller / Owner Phone" required value={form.seller_phone} onChangeText={(v) => set({ seller_phone: v })} keyboardType="phone-pad" />

          <Select
            label="Payment Method"
            required
            value={form.payment_channel}
            options={PAYMENT_METHODS}
            onChange={(v) => set({ payment_channel: v as DealClosureValues['payment_channel'] })}
          />

          <Input label="Payment Transaction Reference" required value={form.payment_reference} onChangeText={(v) => set({ payment_reference: v })} />

          <View className="gap-2">
            <Caption className="font-medium text-ink-secondary">Supporting Documents</Caption>
            <Caption>Signed lease / sale agreement, payment receipt</Caption>
            <PhotoStrip folder="deals/documents" value={form.documents} onChange={(docs) => set({ documents: docs })} max={5} />
          </View>

          <Input label="Remarks (optional)" value={form.remarks} onChangeText={(v) => set({ remarks: v })} multiline />

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          <Button label="Submit Deal" size="lg" loading={saving} disabled={!valid} onPress={submit} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
