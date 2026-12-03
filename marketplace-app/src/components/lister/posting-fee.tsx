import { CircleCheck } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Section } from '@/components/lister/form-bits';
import { Button } from '@/components/ui/button';
import { Body, Caption } from '@/components/ui/typography';
import { birr, defaultDuration, planMessageKey } from '@/lib/posting-fee';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { fetchSubmitPlan, type SubmitPlan } from '@/services/api/my-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** What the screen needs to take the next step: the plan, and the duration picked when the lister has to pay. */
export interface PlanChoice {
  plan: SubmitPlan;
  duration: number | null;
}

/**
 * Step 7's money line (S4.4), the twin of the portal's `PostingFeePanel`: what submitting or renewing will use or cost. A slot, a
 * credit or the free window is one sentence; with billing on and nothing in stock it is a row of durations with their prices (VAT
 * included). It reads `listings.getSubmitPlan`, which spends nothing, so opening it any number of times is safe.
 */
export function PostingFeeSection({ listingId, refreshKey = 0, onChange }: {
  listingId: string;
  refreshKey?: number;
  onChange: (choice: PlanChoice | null) => void;
}) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [plan, setPlan] = useState<SubmitPlan | null>(null);
  const [duration, setDuration] = useState<number | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const next = await fetchSubmitPlan(listingId);
      const pick = defaultDuration(next.options);
      setPlan(next);
      setDuration(pick);
      setState('ready');
      onChange({ plan: next, duration: pick });
    } catch {
      setState('failed');
      onChange(null);
    }
  }, [listingId, onChange]);

  // A fetch whose result is state, which is what an effect is for (the same reason the checks do it).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, refreshKey]);

  const choose = (days: number) => {
    setDuration(days);
    if (plan) onChange({ plan, duration: days });
  };

  return (
    <Section title={t('posting.title')}>
      {state === 'loading' ? (
        <View className="flex-row items-center gap-2">
          <ActivityIndicator color={colors.brand.primary} />
          <Caption>{t('posting.loading')}</Caption>
        </View>
      ) : null}
      {state === 'failed' ? (
        <View className="gap-2">
          <Caption className="text-danger">{t('posting.loadFailed')}</Caption>
          <Button label={t('wizard.review.rerun')} variant="ghost" onPress={() => void load()} />
        </View>
      ) : null}
      {state === 'ready' && plan ? (
        <View className="gap-3">
          {plan.mode !== 'payment' ? (
            <View className="flex-row gap-3">
              <View className="pt-0.5"><CircleCheck size={20} color={colors.brand.primary} strokeWidth={2} /></View>
              <Body className="flex-1 text-[14px]">{t(planMessageKey(plan.mode, plan.source), { days: plan.duration_days ?? 0 })}</Body>
            </View>
          ) : null}
          {plan.mode === 'payment' && plan.options.length === 0 ? <Caption>{t('posting.noPrices')}</Caption> : null}
          {plan.mode === 'payment' && plan.options.length > 0 ? (
            <>
              <Caption>{t('posting.pay')}</Caption>
              <View accessibilityRole="radiogroup" className="gap-2">
                {plan.options.map((o) => {
                  const on = duration === o.duration_days;
                  return (
                    <Pressable
                      key={o.product_id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => choose(o.duration_days)}
                      className={cn('flex-row items-center justify-between gap-3 rounded-field border px-4 py-3', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
                    >
                      <Body className="text-[15px] font-semibold">{t('posting.days', { days: o.duration_days })}</Body>
                      <View className="items-end">
                        <Body className="text-[15px] font-bold">{t('posting.price', { amount: birr(o.total) })}</Body>
                        <Caption>{t('posting.vatIncluded')}</Caption>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          {plan.mode === 'awaiting_payment' && plan.order ? <Caption>{t('posting.awaitingRef', { reference: plan.order.reference })}</Caption> : null}
        </View>
      ) : null}
    </Section>
  );
}
