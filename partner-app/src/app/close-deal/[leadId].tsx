import { useLocalSearchParams, useRouter } from 'expo-router';
import { Banknote, Calculator, CreditCard, FileText, Info, KeyRound, MessageSquare, Users } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Select } from '@/components/ui/select';
import { Caption, Heading } from '@/components/ui/typography';
import { PhotoStrip } from '@/components/upload-field';
import { formatEtb } from '@/lib/format';
import { isPositiveMoney, sanitizeMoneyInput } from '@/lib/money';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { closeDeal, getDealCommissionPreview, getDealPaymentAccounts } from '@/services/deals';
import type { CommissionPreview, DealClosureValues, PaymentAccountRow } from '@/types';

// Payment Method choices for a NEW deal closure. Bank Transfer/Wallet each
// cascade to a second select of the company's registered accounts for that
// city (see PaymentAccountRow); "telebirr"/"chapa" are legacy values kept in
// the DB enum only for historical rows (see lib/labels.ts PAYMENT_METHODS).
const PAYMENT_METHOD_CHOICES: { value: DealClosureValues['payment_channel']; label: string }[] = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'wallet', label: 'Wallet' },
  { value: 'cash', label: 'Cash' },
];

function SectionHeader({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-2">
        {icon}
        <Heading level="h3">{title}</Heading>
      </View>
      {subtitle ? <Caption>{subtitle}</Caption> : null}
    </View>
  );
}

const EMPTY: DealClosureValues = {
  closing_price: '',
  contract_type: 'rental',
  buyer_name: '',
  buyer_phone: '',
  seller_name: '',
  seller_phone: '',
  payment_channel: 'bank_transfer',
  payment_account_id: null,
  payment_reference: '',
  documents: [],
  remarks: '',
  agreement_code: '',
};

export default function CloseDeal() {
  const { leadId } = useLocalSearchParams<{ leadId: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { broker } = useAuth();
  const [form, setForm] = useState<DealClosureValues>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccountRow[]>([]);
  const [commissionPreview, setCommissionPreview] = useState<CommissionPreview | null>(null);
  const [commissionLoading, setCommissionLoading] = useState(false);
  const [commissionError, setCommissionError] = useState<string | undefined>();

  useEffect(() => {
    if (!leadId) return;
    getDealPaymentAccounts(leadId).then((res) => {
      if (res.data) setPaymentAccounts(res.data);
    });
  }, [leadId]);

  // Live commission total — computed server-side from the price + this city's
  // effective commission rule, debounced while the rep is still typing.
  useEffect(() => {
    if (!leadId) return;
    if (!isPositiveMoney(form.closing_price)) {
      queueMicrotask(() => {
        setCommissionPreview(null);
        setCommissionError(undefined);
        setCommissionLoading(false);
      });
      return;
    }
    queueMicrotask(() => setCommissionLoading(true));
    const timer = setTimeout(() => {
      getDealCommissionPreview(leadId, form.closing_price, form.contract_type).then((res) => {
        setCommissionLoading(false);
        setCommissionPreview(res.data ?? null);
        setCommissionError(res.error ?? undefined);
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [leadId, form.closing_price, form.contract_type]);

  const set = (patch: Partial<DealClosureValues>) => setForm((f) => ({ ...f, ...patch }));

  // Bank Transfer → kind 'bank'; Wallet → kind 'wallet'; Cash needs no account.
  const accountKind = form.payment_channel === 'bank_transfer' ? 'bank' : form.payment_channel === 'wallet' ? 'wallet' : null;
  const availableAccounts = accountKind ? paymentAccounts.filter((a) => a.kind === accountKind) : [];
  const selectedAccount = availableAccounts.find((a) => a.id === form.payment_account_id) ?? null;

  const valid =
    isPositiveMoney(form.closing_price) &&
    !!commissionPreview &&
    form.buyer_name.trim().length > 1 &&
    form.buyer_phone.trim().length >= 9 &&
    form.seller_name.trim().length > 1 &&
    form.seller_phone.trim().length >= 9 &&
    form.payment_reference.trim().length > 0 &&
    form.agreement_code.trim().length > 0 &&
    (!accountKind || availableAccounts.length === 0 || !!form.payment_account_id);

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
        <ScrollView
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(20, insets.bottom + 20), gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Card className="flex-row gap-2 bg-brand-tint">
            <Info size={18} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="flex-1 text-brand-dark">
              Nice work closing this one. Just confirm the facts below — commission is calculated automatically
              and is never entered here.
            </Caption>
          </Card>

          <Card className="gap-4">
            <SectionHeader
              icon={<Banknote size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Deal Terms"
            />
            <Input label="Closing Price (ETB)" required value={form.closing_price} onChangeText={(v) => set({ closing_price: sanitizeMoneyInput(v) })} keyboardType="numeric" />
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
          </Card>

          <Card className="gap-4">
            <SectionHeader
              icon={<Users size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Parties to the Deal"
              subtitle="Ask both sides directly — names appear on the legal agreement exactly as entered."
            />
            <Input label="Buyer / Tenant Name" required value={form.buyer_name} onChangeText={(v) => set({ buyer_name: v })} autoCapitalize="words" />
            <Input label="Buyer / Tenant Phone" required value={form.buyer_phone} onChangeText={(v) => set({ buyer_phone: v })} keyboardType="phone-pad" />
            <Input label="Seller / Owner Name" required value={form.seller_name} onChangeText={(v) => set({ seller_name: v })} autoCapitalize="words" />
            <Input label="Seller / Owner Phone" required value={form.seller_phone} onChangeText={(v) => set({ seller_phone: v })} keyboardType="phone-pad" />
          </Card>

          <Card className="gap-3 bg-brand-tint">
            <SectionHeader
              icon={<Calculator size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Commission"
              subtitle="Computed from the closing price and this city's commission rule — never entered manually."
            />
            {commissionLoading ? (
              <Caption className="text-brand-dark">Calculating…</Caption>
            ) : commissionError ? (
              <Caption className="text-danger">{commissionError}</Caption>
            ) : commissionPreview ? (
              <View className="gap-1">
                <View className="flex-row items-baseline justify-between">
                  <Caption className="text-brand-dark">
                    Total Commission ({(commissionPreview.total_commission_pct * 100).toFixed(2)}%)
                  </Caption>
                  <Heading level="h3" className="text-brand-dark">
                    {formatEtb(commissionPreview.total_commission)}
                  </Heading>
                </View>
                <Caption className="font-semibold text-brand-dark">
                  Collect from: {form.contract_type === 'rental' ? 'Tenant' : 'Seller'}
                </Caption>
              </View>
            ) : (
              <Caption className="text-brand-dark">Enter the closing price above to see the commission amount.</Caption>
            )}
          </Card>

          <Card className="gap-4">
            <SectionHeader
              icon={<CreditCard size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Payment"
              subtitle="Their preferred method, asked by phone — City Finance verifies the reference."
            />
            <Select
              label="Payment Method"
              required
              value={form.payment_channel}
              options={PAYMENT_METHOD_CHOICES}
              onChange={(v) =>
                set({ payment_channel: v as DealClosureValues['payment_channel'], payment_account_id: null })
              }
            />
            {accountKind && availableAccounts.length > 0 ? (
              <View className="gap-2">
                <Select
                  label={accountKind === 'bank' ? 'Bank' : 'Wallet'}
                  required
                  value={form.payment_account_id}
                  options={availableAccounts.map((a) => ({ value: a.id, label: a.provider_name }))}
                  onChange={(v) => set({ payment_account_id: v })}
                />
                {selectedAccount ? (
                  <Card className="gap-1 bg-neutral-bg">
                    <View className="flex-row justify-between">
                      <Caption>Account name</Caption>
                      <Caption className="font-semibold text-ink">{selectedAccount.account_name}</Caption>
                    </View>
                    <View className="flex-row justify-between">
                      <Caption>Account number</Caption>
                      <Caption className="font-semibold text-ink">{selectedAccount.account_number}</Caption>
                    </View>
                  </Card>
                ) : null}
              </View>
            ) : null}
            <Input label="Payment Transaction Reference" required value={form.payment_reference} onChangeText={(v) => set({ payment_reference: v })} />
          </Card>

          <Card className="gap-4">
            <SectionHeader
              icon={<KeyRound size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Agreement Code"
              subtitle="The serial from the physical signed paper — must be allocated to you and back a completed, photographed Agreement for this listing."
            />
            <Input
              label="Code Serial"
              required
              value={form.agreement_code}
              onChangeText={(v) => set({ agreement_code: v.toUpperCase() })}
              autoCapitalize="characters"
              placeholder="e.g. GZ-2026-000123"
            />
          </Card>

          <Card className="gap-3">
            <SectionHeader
              icon={<FileText size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Supporting Documents"
              subtitle="Signed lease / sale agreement, payment receipt"
            />
            <PhotoStrip folder="deals/documents" value={form.documents} onChange={(docs) => set({ documents: docs })} max={5} />
          </Card>

          <Card className="gap-3">
            <SectionHeader
              icon={<MessageSquare size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Remarks"
              subtitle="Optional — anything City Finance should know when verifying."
            />
            <Input label="Remarks (optional)" value={form.remarks} onChangeText={(v) => set({ remarks: v })} multiline />
          </Card>

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          <Button label="Submit Deal" size="lg" loading={saving} disabled={!valid} onPress={submit} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
