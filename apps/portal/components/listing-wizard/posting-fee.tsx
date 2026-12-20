'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Loader2, Wallet } from 'lucide-react';
import { getSubmitPlanAction } from '@Gezalink/api/modules/listings/actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { birr, defaultDuration, planMessageKey } from '@/lib/posting-fee';
import { cn } from '@/lib/utils';

type PlanResult = Awaited<ReturnType<typeof getSubmitPlanAction>>;
export type SubmitPlan = Extract<PlanResult, { error: null }>['data'];

/** What the parent needs to take the next step: the plan, and the duration the lister picked when they have to pay. */
export interface PlanChoice {
  plan: SubmitPlan;
  duration: number | null;
}

/**
 * Step 7's "Review & publish" money line (S4.4): says what submitting will use or cost. A slot, a credit or the free window is one
 * sentence; when billing is on and nothing is in stock it is a list of durations with their prices (VAT included). It reads the
 * plan from the service (`getSubmitPlan`), which spends nothing, so opening it any number of times is safe.
 */
export function PostingFeePanel({ listingId, refreshKey = 0, onChange, className }: {
  listingId: string;
  refreshKey?: number;
  onChange: (choice: PlanChoice | null) => void;
  className?: string;
}) {
  const t = useTranslations('posting');
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [plan, setPlan] = useState<SubmitPlan | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const groupId = useId();

  const load = useCallback(async () => {
    setState('loading');
    const res = await getSubmitPlanAction(listingId);
    if (res.error) {
      setState('failed');
      onChange(null);
      return;
    }
    setPlan(res.data);
    const pick = defaultDuration(res.data.options);
    setDuration(pick);
    setState('ready');
    onChange({ plan: res.data, duration: pick });
  }, [listingId, onChange]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load-on-mount and on refresh: `load` sets the loading state before it requests the plan
  useEffect(() => { void load(); }, [load, refreshKey]);

  const choose = (days: number) => {
    setDuration(days);
    if (plan) onChange({ plan, duration: days });
  };

  return (
    <section aria-labelledby={`${groupId}-h`} className={cn('rounded-2xl border border-border bg-card p-5 shadow-sm', className)}>
      <h3 id={`${groupId}-h`} className="flex items-center gap-2 text-sm font-semibold"><Wallet className="size-4" aria-hidden /> {t('title')}</h3>
      {state === 'loading' && (
        <p className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {t('loading')}
        </p>
      )}
      {state === 'failed' && <Alert className="mt-3"><AlertDescription>{t('loadFailed')}</AlertDescription></Alert>}
      {state === 'ready' && plan && (
        <div className="mt-3 space-y-3">
          {plan.mode !== 'payment' && (
            <p className="flex items-start gap-2 text-sm">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-brand-text" aria-hidden />
              <span>{(t as unknown as (k: string, v?: Record<string, unknown>) => string)(planMessageKey(plan.mode, plan.source), { days: plan.duration_days ?? 0 })}</span>
            </p>
          )}
          {plan.mode === 'payment' && plan.options.length === 0 && <Alert><AlertDescription>{t('noPrices')}</AlertDescription></Alert>}
          {plan.mode === 'payment' && plan.options.length > 0 && (
            <>
              <p className="text-sm text-muted-foreground">{t('pay')}</p>
              <div role="radiogroup" aria-labelledby={`${groupId}-h`} className="grid gap-2 sm:grid-cols-3">
                {plan.options.map((o) => {
                  const on = duration === o.duration_days;
                  return (
                    <label
                      key={o.product_id}
                      className={cn('flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-sm', on ? 'border-primary bg-brand-light/50' : 'border-border hover:bg-muted')}
                    >
                      <input type="radio" name={`${groupId}-d`} className="sr-only" checked={on} onChange={() => choose(o.duration_days)} />
                      <span className="font-medium">{t('days', { days: o.duration_days })}</span>
                      <span className="text-base font-semibold">{t('price', { amount: birr(o.total) })}</span>
                      <span className="text-xs text-muted-foreground">{t('vatIncluded')}</span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
          {plan.mode === 'awaiting_payment' && plan.order && (
            <p className="text-sm text-muted-foreground">{t('awaitingRef', { reference: plan.order.reference })}</p>
          )}
        </div>
      )}
    </section>
  );
}
