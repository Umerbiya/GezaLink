import { useFocusEffect, useRouter } from 'expo-router';
import { Receipt } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { plansOpen } from '@/lib/app-flags';
import { cn } from '@/lib/cn';
import { formatDateLong } from '@/lib/date';
import { formatAmount } from '@/lib/format';
import { birr } from '@/lib/posting-fee';
import { buyablePlans, daysUntil, planActions, planState, upgradeTargets } from '@/lib/plan';
import { planErrorMessage } from '@/lib/plan-errors';
import { useTranslation } from '@/providers/locale-provider';
import { useFlags } from '@/providers/remote-config-provider';
import {
  cancelPlan,
  downgradePlan,
  fetchMyPlan,
  fetchPricing,
  renewPlan,
  subscribeToPlan,
  upgradePlan,
  type BillingPeriod,
  type MyPlan,
  type PlanOrderView,
  type Pricing,
  type PricingPlan,
} from '@/services/api/plan-repo';
import { fetchMyAgency } from '@/services/api/agency-repo';
import { useThemeColors } from '@/theme/use-theme-colors';


/**
 * Plan & billing (S6.4, spec `monetization.md` §5): the pricing sheet for someone with no plan, and for a member their plan, what they have
 * used, the order that waits on payment and the five doors (renew, upgrade, move to a smaller plan, stop renewing, keep renewing). Every door
 * is the server's (S4.6); this screen only draws the buttons the status allows (`lib/plan.ts`). A plan is paid like any order, on
 * `/orders/<id>`: the three calls that open one send the person there.
 */
export default function PlanScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t, locale } = useTranslation();
  const date = (iso: string) => formatDateLong(Date.parse(iso), locale);
  const on = plansOpen(useFlags());
  const [plan, setPlan] = useState<MyPlan | null>(null);
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [agency, setAgency] = useState(false);
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      const [mine, sheet, mineAgency] = await Promise.all([fetchMyPlan(), fetchPricing(), fetchMyAgency().catch(() => null)]);
      setPlan(mine);
      setPricing(sheet);
      setAgency(mineAgency !== null);
      setError(undefined);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const state = planState(plan);
  const actions = planActions(plan);
  const sub = plan?.subscription ?? null;
  const planName = (p: { name_en: string; name_am: string }) => (locale === 'am' ? p.name_am : p.name_en);
  const buyable = useMemo(() => (pricing ? buyablePlans(pricing.plans, period, agency ? 'agency' : 'individual') : []), [pricing, period, agency]);
  const bigger = useMemo(
    () => (pricing && sub ? upgradeTargets(buyablePlans(pricing.plans, sub.billing_period, agency ? 'agency' : 'individual'), sub.plan.listing_quota ?? 0) : []),
    [pricing, sub, agency],
  );
  const smaller = useMemo(
    () => (pricing && sub ? pricing.plans.filter((p) => p.id !== sub.plan.id && p.listing_quota < (sub.plan.listing_quota ?? 0)) : []),
    [pricing, sub],
  );

  const run = async (work: () => Promise<unknown>, after?: (result: unknown) => void) => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      after?.(await work());
      await load();
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };
  const toOrder = (result: unknown) => router.push({ pathname: '/orders/[id]', params: { id: (result as PlanOrderView).id } });

  const confirmCancel = () => {
    if (!sub) return;
    Alert.alert(t('plan.cancel'), t('plan.cancelConfirm', { date: date(sub.current_period_end) }), [
      { text: t('plan.keepPlan'), style: 'cancel' },
      { text: t('plan.cancel'), style: 'destructive', onPress: () => void run(() => cancelPlan(true), () => setNote(t('plan.done.cancel'))) },
    ]);
  };

  const PlanCard = ({ p, cta, onPress, hint }: { p: PricingPlan; cta: string; onPress: () => void; hint?: string }) => {
    const price = p.prices[period];
    return (
      <View className="gap-1 rounded-card border border-card-border bg-card-bg p-4">
        <Heading level="h3">{planName(p)}</Heading>
        <Body className="font-semibold text-brand-dark">
          {price ? t(period === 'monthly' ? 'plan.price.monthly' : 'plan.price.yearly', { amount: formatAmount(price.amount) }) : t('plan.noPrice')}
        </Body>
        <Caption>{t('plan.quota', { count: p.listing_quota })}</Caption>
        <Caption>{t('plan.duration', { days: p.max_listing_duration_days })}</Caption>
        <Caption>
          {t('plan.boosts', { premium: p.monthly_boost_credits.premium, featured: p.monthly_boost_credits.featured, refresh: p.monthly_boost_credits.refresh })}
        </Caption>
        {p.analytics ? <Caption>{t('plan.analytics')}</Caption> : null}
        {p.priority_support ? <Caption>{t('plan.support')}</Caption> : null}
        {hint ? <Caption className="pt-1">{hint}</Caption> : null}
        <View className="pt-2">
          <Button label={cta} onPress={onPress} disabled={busy || !price} loading={busy} fullWidth />
        </View>
      </View>
    );
  };

  const periodPicker = (
    <View className="flex-row gap-2" accessibilityRole="radiogroup" accessibilityLabel={t('plan.choosePeriod')}>
      {(['monthly', 'yearly'] as const).map((p) => (
        <Pressable
          key={p}
          accessibilityRole="radio"
          accessibilityState={{ checked: period === p }}
          onPress={() => setPeriod(p)}
          className={cn('h-11 flex-1 items-center justify-center rounded-pill border', period === p ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
        >
          <Body className={cn('font-medium', period === p && 'text-brand-primary')}>{t(`plan.period.${p}`)}</Body>
        </Pressable>
      ))}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('plan.title')} subtitle={t('plan.subtitle')} onBack={() => router.back()} />
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : !on ? (
        <View className="flex-1 items-center justify-center p-6">
          <Caption className="text-center">{t('plan.unavailable')}</Caption>
        </View>
      ) : !plan || !pricing ? (
        <View className="flex-1 items-center justify-center gap-4 p-6">
          <Caption className="text-center text-danger">{error}</Caption>
          <Button label={t('plan.retry')} onPress={() => void load()} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.brand.primary} />}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 16 }}
        >
          <View accessibilityLiveRegion="polite" className="gap-1">
            {error ? <Caption className="text-danger">{error}</Caption> : null}
            {note ? <Caption>{note}</Caption> : null}
          </View>

          {sub ? (
            <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
              <Caption>{t('plan.current')}</Caption>
              <View className="flex-row items-center justify-between">
                <Heading level="h2">{planName(sub.plan)}</Heading>
                <Body className="font-semibold text-brand-dark">{t(`plan.status.${sub.status}`)}</Body>
              </View>
              <Caption>
                {state === 'ended'
                  ? t('plan.endedOn', { date: date(sub.ended_at ?? sub.current_period_end) })
                  : sub.cancel_at_period_end
                    ? t('plan.paidUntil', { date: date(sub.current_period_end) })
                    : t('plan.renewsOn', { date: date(sub.current_period_end) })}
                {state !== 'ended' ? ` (${daysUntil(sub.current_period_end)})` : ''}
              </Caption>
              {sub.grace_until && state === 'past_due' ? <Caption className="text-danger">{t('plan.graceUntil', { date: date(sub.grace_until) })}</Caption> : null}
              {sub.pending_plan ? <Caption>{t('plan.pendingPlan', { plan: planName(sub.pending_plan), date: date(sub.pending_plan.at) })}</Caption> : null}
              {plan.usage ? (
                <>
                  <Caption>{t('plan.usage', { used: plan.usage.listings_used, quota: plan.usage.listing_quota })}</Caption>
                  <Caption>
                    {t('plan.credits', {
                      premium: plan.usage.credits.premium.count,
                      featured: plan.usage.credits.featured.count,
                      refresh: plan.usage.credits.refresh.count,
                    })}
                  </Caption>
                </>
              ) : null}
            </View>
          ) : (
            <View className="gap-1 rounded-card border border-card-border bg-card-bg p-4">
              <Heading level="h3">{t('plan.noPlan')}</Heading>
              <Caption>{t('plan.noPlanHint')}</Caption>
            </View>
          )}

          {plan.open_order || plan.renewal_order ? (
            <View className="gap-2 rounded-card border border-card-border bg-brand-tint p-4">
              <Caption>{t('plan.openOrder', { reference: (plan.open_order ?? plan.renewal_order)!.reference })}</Caption>
              <Button
                label={t('plan.payOrder')}
                variant="secondary"
                onPress={() => router.push({ pathname: '/orders/[id]', params: { id: (plan.open_order ?? plan.renewal_order)!.id } })}
              />
            </View>
          ) : null}

          {sub && (actions.canRenew || actions.cancelAction) ? (
            <View className="gap-2">
              {actions.canRenew && !plan.renewal_order ? <Button label={t('plan.renew')} disabled={busy} onPress={() => void run(renewPlan, toOrder)} /> : null}
              {actions.cancelAction === 'cancel' ? <Button label={t('plan.cancel')} variant="ghost" disabled={busy} onPress={confirmCancel} /> : null}
              {actions.cancelAction === 'resume' ? (
                <Button label={t('plan.resume')} variant="secondary" disabled={busy} onPress={() => void run(() => cancelPlan(false), () => setNote(t('plan.done.resume')))} />
              ) : null}
            </View>
          ) : null}

          {actions.canUpgrade && bigger.length > 0 ? (
            <View className="gap-3">
              <Heading level="h3">{t('plan.upgrade')}</Heading>
              {bigger.map((p) => (
                <PlanCard key={p.id} p={p} cta={t('plan.select', { plan: planName(p) })} hint={t('plan.upgradeNote')} onPress={() => void run(() => upgradePlan(p.id), toOrder)} />
              ))}
            </View>
          ) : null}

          {actions.canDowngrade && smaller.length > 0 ? (
            <View className="gap-3">
              <Heading level="h3">{t('plan.downgrade')}</Heading>
              {smaller.map((p) => (
                <PlanCard
                  key={p.id}
                  p={p}
                  cta={t('plan.select', { plan: planName(p) })}
                  hint={t('plan.downgradeNote')}
                  onPress={() => void run(() => downgradePlan(p.id), () => setNote(t('plan.done.downgrade')))}
                />
              ))}
              {sub?.pending_plan ? <Button label={t('plan.keepPlan')} variant="ghost" disabled={busy} onPress={() => void run(() => downgradePlan(null))} /> : null}
            </View>
          ) : null}

          {actions.canSubscribe ? (
            <View className="gap-3">
              <Heading level="h3">{t('plan.choose')}</Heading>
              {periodPicker}
              {buyable.map((p) => (
                <PlanCard key={p.id} p={p} cta={t('plan.select', { plan: planName(p) })} onPress={() => void run(() => subscribeToPlan(p.id, period), toOrder)} />
              ))}
            </View>
          ) : null}

          <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
            <Heading level="h3">{t('plan.paymentsTitle')}</Heading>
            {plan.payments.length === 0 ? <Caption>{t('plan.paymentsEmpty')}</Caption> : null}
            {plan.payments.map((p) => (
              <View key={`${p.order_id}-${p.period_from}`} className="flex-row items-center justify-between border-t border-card-border pt-2">
                <View className="flex-1">
                  <Body className="text-[15px]">{t(`plan.payment.${p.action}`)}</Body>
                  <Caption>
                    {date(p.period_from)} - {date(p.period_to)}
                  </Caption>
                </View>
                <Body className="font-semibold">{t('posting.price', { amount: birr(p.total) })}</Body>
              </View>
            ))}
            <Pressable accessibilityRole="link" onPress={() => router.push('/invoices')} className="flex-row items-center gap-2 pt-2">
              <Receipt size={16} color={colors.brand.primary} strokeWidth={2} />
              <Body className="font-medium text-brand-primary">{t('plan.invoicesLink')}</Body>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
