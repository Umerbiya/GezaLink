import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb } from '@/lib/format';
import { COMMISSION_STATUS_LABEL, PAYMENT_METHODS, commissionTone } from '@/lib/labels';
import { getBrokerDeal } from '@/services/deals';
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
      </ScrollView>
    </Screen>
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
