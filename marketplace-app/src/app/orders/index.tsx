import { useFocusEffect, useRouter } from 'expo-router';
import { ReceiptText } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatDateLong } from '@/lib/date';
import { birr } from '@/lib/posting-fee';
import { orderSubject, sortOrders } from '@/lib/orders';
import { planErrorMessage } from '@/lib/plan-errors';
import { useTranslation } from '@/providers/locale-provider';
import { fetchMyOrders, type OrderView } from '@/services/api/orders-repo';
import { useThemeColors } from '@/theme/use-theme-colors';


/**
 * "Orders" (dec-23 5.2, the web's `/dashboard/orders`): every order the member has opened, unpaid first, so a purchase left half way can
 * be found again and paid on `/orders/<id>`. Not gated by a flag: someone who already sent money must be able to reach it.
 */
export default function OrdersScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t, locale } = useTranslation();
  const date = (iso: string) => formatDateLong(Date.parse(iso), locale);
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setOrders(sortOrders(await fetchMyOrders()));
      setError(undefined);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setRefreshing(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('orderList.title')} subtitle={t('orderList.subtitle')} onBack={() => router.back()} />
      {orders === null && !error ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.brand.primary} />}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 12, flexGrow: 1 }}
        >
          {error ? (
            <View accessibilityLiveRegion="polite" className="gap-3">
              <Caption className="text-danger">{error}</Caption>
              <Button label={t('common.retry')} variant="secondary" onPress={() => void load()} />
            </View>
          ) : null}
          {orders?.length === 0 ? <EmptyState icon={ReceiptText} title={t('orderList.empty')} description={t('orderList.emptyHint')} /> : null}
          {orders?.map((o) => {
            const unpaid = o.status === 'awaiting_payment' || o.status === 'rejected';
            return (
              <Pressable
                key={o.id}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.id } })}
                className="gap-1 rounded-card border border-card-border bg-card-bg p-4"
                style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
              >
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <Body className="font-semibold">{t(`orderList.for.${orderSubject(o.items)}`)}</Body>
                  <Caption className={cn('font-semibold', unpaid ? 'text-gold' : 'text-ink-secondary')}>{t(`orderList.status.${o.status}`)}</Caption>
                </View>
                <Body>{t('orderList.total', { amount: birr(o.total) })}</Body>
                <Caption>{t('orderList.reference', { reference: o.reference })}</Caption>
                <Caption>{t('orderList.opened', { date: date(o.created_at) })}</Caption>
                {o.status === 'awaiting_payment' ? <Caption>{t('orderList.payBefore', { date: date(o.expires_at) })}</Caption> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
