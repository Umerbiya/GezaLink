import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { AlertTriangle, CheckCircle2, Clock, Handshake, Wallet, XCircle } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { EmptyState, LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb } from '@/lib/format';
import { COMMISSION_STATUS_LABEL, commissionTone } from '@/lib/labels';
import { useThemeColors } from '@/providers/theme-provider';
import { listBrokerDeals } from '@/services/deals';
import type { BrokerDeal, DealFilterBucket } from '@/types';

const BUCKETS = [
  { value: 'all', label: 'All' },
  { value: 'correction', label: 'Fix' },
  { value: 'pending', label: 'Pending' },
  { value: 'active', label: 'Active' },
  { value: 'paid', label: 'Paid' },
];

export default function Deals() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const params = useLocalSearchParams<{ bucket?: string }>();
  const [bucket, setBucket] = useState<DealFilterBucket>((params.bucket as DealFilterBucket) ?? 'all');
  const [items, setItems] = useState<BrokerDeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (b: DealFilterBucket) => {
    const res = await listBrokerDeals(b);
    setItems(res.data ?? []);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(bucket);
    }, [load, bucket]),
  );

  const onBucket = (b: string) => {
    setBucket(b as DealFilterBucket);
    setLoading(true);
    void load(b as DealFilterBucket);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load(bucket);
    setRefreshing(false);
  };

  return (
    <View className="flex-1 bg-neutral-bg" style={{ paddingTop: insets.top + 12 }}>
      <Heading level="h1" className="px-5 pb-3">
        My Deals
      </Heading>
      <View className="pb-2 pl-5">
        <Segmented options={BUCKETS} value={bucket} onChange={onBucket} />
      </View>

      {loading ? (
        <LoadingScreen />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.payout_id ?? i.transaction_id}
          contentContainerStyle={{ padding: 20, paddingBottom: tabBarHeight, gap: 12, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />}
          renderItem={({ item }) => (
            <DealCard
              deal={item}
              // A deal closed but not yet verified has no payout row (A2) — get_broker_deal
              // accepts the transaction id in that window.
              onPress={() =>
                router.push({ pathname: '/deal/[id]', params: { id: item.payout_id ?? item.transaction_id } })
              }
            />
          )}
          ListEmptyComponent={
            <EmptyState
              title="No deals here"
              message="Closed deals and commissions will appear in this tab."
              icon={<Handshake size={24} color={colors.brand.primary} strokeWidth={2} />}
            />
          }
        />
      )}
    </View>
  );
}

function DealCard({ deal, onPress }: { deal: BrokerDeal; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Card className="gap-2" onPress={onPress}>
      <Body className="font-semibold" numberOfLines={1}>
        {deal.listing_title}
      </Body>
      <View className="flex-row justify-between">
        <Caption>Closing Price</Caption>
        <Caption className="font-medium text-ink">{formatEtb(deal.closing_price)}</Caption>
      </View>
      <View className="flex-row justify-between">
        <Caption>Your Commission</Caption>
        {/* Null until City Finance verifies and the payout is created (A2) —
            never render it as ETB 0. */}
        <Caption className="font-semibold text-brand-primary">
          {deal.commission_amount != null ? formatEtb(deal.commission_amount) : 'Pending verification'}
        </Caption>
      </View>
      {deal.invoice_number ? (
        <View className="flex-row justify-between">
          <Caption>Invoice</Caption>
          <Caption className="font-medium text-ink">{deal.invoice_number}</Caption>
        </View>
      ) : null}

      <View className="mt-1 flex-row items-center gap-1.5">
        {deal.bucket === 'correction' ? (
          <>
            <AlertTriangle size={14} color={colors.warning} strokeWidth={2} />
            <Caption className="font-semibold text-warning">Needs your correction</Caption>
          </>
        ) : deal.bucket === 'abandoned' ? (
          <>
            <XCircle size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="font-semibold text-ink-muted">Deal ended</Caption>
          </>
        ) : deal.bucket === 'pending' ? (
          <>
            <Clock size={14} color={colors.warning} strokeWidth={2} />
            <Caption className="font-semibold text-warning">Pending Financial Verification</Caption>
          </>
        ) : deal.bucket === 'paid' ? (
          <>
            <CheckCircle2 size={14} color={colors.success} strokeWidth={2} />
            <Caption className="font-semibold text-success">
              Paid{deal.payment_date ? ` — ${formatDate(deal.payment_date)}` : ''}
            </Caption>
          </>
        ) : (
          <>
            <Wallet size={14} color={colors.ink.muted} strokeWidth={2} />
            <Badge
              label={`Commission ${COMMISSION_STATUS_LABEL[deal.commission_status ?? 'pending']}`}
              tone={commissionTone(deal.commission_status)}
            />
          </>
        )}
      </View>
    </Card>
  );
}
