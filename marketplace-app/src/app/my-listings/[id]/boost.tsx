import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption, Heading } from '@/components/ui/typography';
import type { MessageKey } from '@/i18n/messages';
import { boostOffered } from '@/lib/app-flags';
import { birr, BOOST_KINDS, blockerKey, type BoostKind } from '@/lib/boost';
import { formatAppointmentDate } from '@/lib/date';
import { listingErrorMessage } from '@/lib/listing-errors';
import { useTranslation } from '@/providers/locale-provider';
import { useFlags } from '@/providers/remote-config-provider';
import { applyBoost, buyBoost, cancelBoost, fetchBoostPlan, type BoostPlan } from '@/services/api/boost-repo';

const when = (iso: string): string => formatAppointmentDate(new Date(iso).getTime());

/**
 * "Boost this listing" (S4.5, spec monetization §4): the three products with a plain explanation and an example of where the listing
 * would appear, what the lister already holds, and for each either a spend of stock or a purchase. Nothing here decides a rule: the
 * plan comes from the server (the same blockers the SQL door enforces) and a refusal is shown with its own copy.
 */
export default function BoostListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  // Reachable by a link whatever the flags say: nothing to spend or buy unless boosts are on sale. Cancelling stays.
  const offered = boostOffered(useFlags());
  const [plan, setPlan] = useState<BoostPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setPlan(await fetchBoostPlan(id));
    } catch (err) {
      setProblem(listingErrorMessage(err, t));
    }
  }, [id, t]);

  // A fetch whose result is state, which is what an effect is for (the same reason the posting-fee section does it).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const done = await work();
      Alert.alert(done);
      await load();
    } catch (err) {
      setProblem(listingErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const apply = (kind: BoostKind, days: number | null) =>
    run(async () => {
      const a = await applyBoost(id, kind, days);
      if (kind === 'refresh') return t('boost.refreshed');
      return a.status === 'scheduled' ? t('boost.appliedQueued', { date: when(a.starts_at) }) : t('boost.applied');
    });

  const buy = async (productId: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const order = await buyBoost(id, productId);
      router.replace({ pathname: '/orders/[id]', params: { id: order.id } });
    } catch (err) {
      setProblem(listingErrorMessage(err, t));
      setBusy(false);
    }
  };

  const cancel = (boostId: string) =>
    run(async () => {
      const r = await cancelBoost(boostId);
      return r.days_credited > 0 ? t('boost.cancelledCredit', { days: r.days_credited }) : t('boost.cancelledNone');
    });

  const running = plan?.boosts.filter((b) => b.status === 'active' || b.status === 'scheduled') ?? [];
  const daysLabel = (n: number) => (n === 1 ? t('boost.day') : t('boost.days', { count: n }));

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('boost.title')} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }}>
        {plan && offered ? <Caption>{t('boost.intro')}</Caption> : null}
        {problem ? (
          <View className="rounded-field border border-danger bg-danger-bg px-4 py-3">
            <Caption className="text-danger">{problem}</Caption>
          </View>
        ) : null}
        {!plan && !problem ? <ActivityIndicator accessibilityLabel={t('boost.loading')} /> : null}

        {plan && !offered ? <Caption>{t('boost.notOnSale')}</Caption> : null}

        {plan && offered && !plan.boostable && running.length === 0 ? (
          <View className="rounded-field border border-card-border bg-card-bg px-4 py-3">
            <Caption>{t('boost.notLive')}</Caption>
          </View>
        ) : null}

        {running.length > 0 ? (
          <View className="gap-2">
            <Body className="font-semibold">{t('boost.running')}</Body>
            {running.map((b) => (
              <View key={b.id} className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
                <View className="flex-row flex-wrap items-center gap-2">
                  <Badge tone={b.kind === 'featured' ? 'gold' : 'neutral'} label={t(`boost.${b.kind}.name` as MessageKey)} />
                  <Caption>{b.status === 'scheduled' ? t('boost.startsOn', { date: when(b.starts_at) }) : b.ends_at ? t('boost.until', { date: when(b.ends_at) }) : ''}</Caption>
                </View>
                <Button label={t('boost.cancel')} variant="secondary" disabled={busy} onPress={() => void cancel(b.id)} />
              </View>
            ))}
          </View>
        ) : null}

        {plan && offered && plan.boostable
          ? BOOST_KINDS.map((kind) => {
              const blocker = plan.blockers.find((b) => b.kind === kind && b.blocker);
              const stock = plan.stock.filter((s) => s.kind === kind && s.count > 0).sort((a, b) => (a.duration_days ?? 0) - (b.duration_days ?? 0));
              const options = plan.options.filter((o) => o.kind === kind).sort((a, b) => (a.duration_days ?? a.pack_size ?? 0) - (b.duration_days ?? b.pack_size ?? 0));
              return (
                <View key={kind} testID={`boost-${kind}`} className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
                  <View className="gap-1">
                    <Heading level="h3">{t(`boost.${kind}.name` as MessageKey)}</Heading>
                    <Body>{t(`boost.${kind}.what` as MessageKey)}</Body>
                    <Caption>{t(`boost.${kind}.example` as MessageKey)}</Caption>
                  </View>

                  {blocker ? (
                    <Caption>{t(blockerKey(blocker.blocker!) as MessageKey, { date: blocker.next_at ? when(blocker.next_at) : '' })}</Caption>
                  ) : (
                    <View className="gap-2">
                      {stock.map((s) => (
                        <Button
                          key={`${s.kind}-${s.duration_days}`}
                          label={s.duration_days ? t('boost.useDays', { days: s.duration_days, count: s.count }) : `${t('boost.use')} · ${t('boost.inStock', { count: s.count })}`}
                          disabled={busy}
                          onPress={() => void apply(kind, s.duration_days)}
                        />
                      ))}
                      {stock.length === 0 && options.length === 0 ? <Caption>{t('boost.notOnSale')}</Caption> : null}
                      {options.map((o) => (
                        <View key={o.product_id} className="gap-1 border-t border-card-border pt-3">
                          <Body className="font-medium">
                            {o.duration_days ? daysLabel(o.duration_days) : (o.pack_size ?? 1) === 1 ? t('boost.packOne') : t('boost.pack', { count: o.pack_size ?? 1 })}
                          </Body>
                          <Caption>{t('boost.price', { price: birr(o.total) })}</Caption>
                          {kind === 'featured' && o.starts_at ? <Caption>{o.queued ? t('boost.queuedNote', { date: when(o.starts_at) }) : t('boost.startsNow')}</Caption> : null}
                          <Button label={t('boost.buy', { price: birr(o.total) })} variant="secondary" disabled={busy} onPress={() => void buy(o.product_id)} />
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })
          : null}
      </ScrollView>
    </SafeAreaView>
  );
}
