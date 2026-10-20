import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb } from '@/lib/format';
import { COMMISSION_STATUS_LABEL, PAYMENT_METHODS, commissionTone } from '@/lib/labels';
import { isPositiveMoney, sanitizeMoneyInput } from '@/lib/money';
import { abandonDeal, getBrokerDeal, raiseDispute, resubmitDeal } from '@/services/deals';
import type { BrokerDeal } from '@/types';

const CHANNEL_LABEL = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m.label]));

export default function DealDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [deal, setDeal] = useState<BrokerDeal | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await getBrokerDeal(id);
    setDeal(res.data ?? null);
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (loading) return <LoadingScreen />;
  if (!deal) {
    return (
      <Screen edges="none">
        <Header title="Deal Detail" />
        <View className="flex-1 items-center justify-center">
          <Body className="font-semibold">Deal not found</Body>
        </View>
      </Screen>
    );
  }

  const paid = deal.commission_status === 'settled';

  return (
    <Screen edges="none">
      <Header title="Deal Detail" />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }}>
        {deal.bucket === 'correction' ? <CorrectionPanel deal={deal} onDone={load} /> : null}
        {deal.bucket === 'abandoned' ? (
          <Section title="Deal ended">
            <Body>{deal.abandon_reason ?? 'This deal was ended.'}</Body>
          </Section>
        ) : null}

        {/* Property */}
        <Section title="Property">
          <Body className="font-semibold">{deal.listing_title}</Body>
          <Button label="View Listing" variant="ghost" onPress={() => router.push({ pathname: '/listing/[id]', params: { id: deal.listing_id } })} />
        </Section>

        {/* Transaction */}
        <Section title="Transaction">
          <Row label="Contract Type" value={deal.contract_type === 'sale' ? 'Sale' : 'Rental'} />
          <Row label="Closing Price" value={formatEtb(deal.closing_price)} />
          <Row label="Payment Method" value={deal.payment_channel ? CHANNEL_LABEL[deal.payment_channel] ?? deal.payment_channel : '—'} />
          <Row label="Invoice No." value={deal.invoice_number ?? 'Pending'} />
          <Row label="Invoice Status" value={deal.invoice_status ? deal.invoice_status[0].toUpperCase() + deal.invoice_status.slice(1) : 'Pending'} />
        </Section>

        {/* Tenant */}
        <Section title="Buyer / Tenant">
          <Row label="Name" value={deal.buyer_name ?? '—'} />
          <Row label="Phone" value={deal.buyer_phone ?? '—'} />
        </Section>

        {/* Seller */}
        <Section title="Seller / Owner">
          <Row label="Name" value={deal.seller_name ?? '—'} />
          <Row label="Phone" value={deal.seller_phone ?? '—'} />
        </Section>

        {/* Commission. The broker's own share only exists once City Finance verifies
            the deal and creates the payout (A2); until then show the frozen total
            and say plainly that the split is still to come. */}
        <Section title="Your Commission">
          {deal.commission_amount != null ? (
            <View className="flex-row items-center justify-between">
              <Heading level="h2" className="text-brand-primary">
                {formatEtb(deal.commission_amount)}
              </Heading>
              <Badge label={COMMISSION_STATUS_LABEL[deal.commission_status ?? 'pending']} tone={commissionTone(deal.commission_status)} />
            </View>
          ) : (
            <Body className="font-semibold text-warning">Pending Financial Verification</Body>
          )}
          {deal.total_commission != null ? (
            <Row label="Total Commission" value={formatEtb(deal.total_commission)} />
          ) : null}
          <Caption className="mt-1">
            {deal.commission_amount != null
              ? 'Commission amounts are calculated by the system and are read-only.'
              : 'Commission amounts are calculated by the system and are read-only. Your share is worked out when City Finance verifies this deal.'}
          </Caption>
        </Section>

        {/* Commission payment — only once paid */}
        {paid ? (
          <Section title="Commission Payment">
            <Row label="Method" value={deal.payment_channel ? CHANNEL_LABEL[deal.payment_channel] ?? deal.payment_channel : '—'} />
            <Row label="Reference" value={deal.payment_reference ?? '—'} />
            <Row label="Date" value={deal.payment_date ? formatDate(deal.payment_date) : '—'} />
            <Row label="Paid By" value="Finance Team" />
          </Section>
        ) : null}

        <DisputePanel deal={deal} onDone={load} />
      </ScrollView>
    </Screen>
  );
}

/**
 * P4.7: something is wrong with the deal or the payout. If a payout exists and is not yet paid
 * it is the payout that is disputed (and held); otherwise the deal. Staff take it from there.
 */
function DisputePanel({ deal, onDone }: { deal: BrokerDeal; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const subject =
    deal.payout_id && deal.commission_status && deal.commission_status !== 'settled' && deal.commission_status !== 'rejected'
      ? ({ type: 'payout', id: deal.payout_id } as const)
      : deal.bucket === 'abandoned'
        ? null
        : ({ type: 'deal', id: deal.transaction_id } as const);
  if (!subject) return null;

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    const res = await raiseDispute(subject, reason);
    setBusy(false);
    if (res.error) return setError(res.error);
    setReason('');
    Alert.alert('Dispute raised', subject.type === 'payout' ? 'Your payout is on hold until staff resolve it.' : 'Staff will review this deal.');
    await onDone();
  };

  return (
    <Section title="Something wrong?">
      <Caption>
        {subject.type === 'payout'
          ? 'Tell us what is wrong with your commission. Raising a dispute puts the payout on hold until staff resolve it.'
          : 'Tell us what is wrong with this deal. Staff will review it.'}
      </Caption>
      <Input label="What is wrong?" value={reason} onChangeText={setReason} multiline />
      {error ? <Caption className="text-danger">{error}</Caption> : null}
      <Button label="Raise a dispute" variant="ghost" loading={busy} disabled={busy || reason.trim().length < 5} onPress={submit} />
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2">
      <Caption className="font-semibold uppercase tracking-wider text-ink-muted">{title}</Caption>
      <Card className="gap-2.5">{children}</Card>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="font-semibold text-ink">{value}</Caption>
    </View>
  );
}

/**
 * City Finance sent this deal back (P3.1). The closer can correct the price, the payment
 * reference or the remarks and resubmit, or end the deal. Ending it is deliberate: it makes the
 * offer fall through and reopens the listing, so it asks for a reason and a confirmation.
 */
function CorrectionPanel({ deal, onDone }: { deal: BrokerDeal; onDone: () => Promise<void> }) {
  const [price, setPrice] = useState('');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const priceOk = price.trim() === '' || isPositiveMoney(price);

  const resubmit = async () => {
    setBusy(true);
    setError(undefined);
    const res = await resubmitDeal(deal.transaction_id, { closing_price: price, payment_reference: reference, remarks });
    setBusy(false);
    if (res.error) return setError(res.error);
    Alert.alert('Deal resubmitted', 'City Finance will verify it again.');
    await onDone();
  };

  const abandon = () => {
    if (!reason.trim()) return setError('Please give a reason for ending the deal.');
    Alert.alert('End this deal?', 'The offer will fall through and the listing will reopen. This cannot be undone.', [
      { text: 'Keep deal', style: 'cancel' },
      {
        text: 'End deal',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(undefined);
          const res = await abandonDeal(deal.transaction_id, reason);
          setBusy(false);
          if (res.error) return setError(res.error);
          await onDone();
        },
      },
    ]);
  };

  return (
    <Section title="Needs your correction">
      <Body className="font-semibold text-warning">{deal.correction_reason ?? 'City Finance sent this deal back.'}</Body>
      <Caption>Fill only what needs changing; everything else stays as submitted.</Caption>
      <Input label="Corrected closing price (ETB)" value={price} onChangeText={(v) => setPrice(sanitizeMoneyInput(v))} keyboardType="numeric" />
      <Input label="Payment transaction reference" value={reference} onChangeText={setReference} />
      <Input label="Remarks" value={remarks} onChangeText={setRemarks} multiline />
      <Button label="Resubmit deal" loading={busy} disabled={busy || !priceOk} onPress={resubmit} />
      <Input label="Reason for ending the deal" value={reason} onChangeText={setReason} multiline />
      <Button label="End deal" variant="ghost" disabled={busy} onPress={abandon} />
      {error ? <Caption className="text-danger">{error}</Caption> : null}
    </Section>
  );
}
