'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Sparkles } from 'lucide-react';
import { subscribeAction } from '@Gezalink/api/modules/billing/actions';
import type { PricingPlan } from '@Gezalink/api/modules/billing';
import { Link, useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { StatusBadges } from '@/components/badges/trust-badges';
import { birr } from '@/lib/posting-fee';
import { changeKind, planErrorKey, yearlySavingPercent } from '@/lib/plan';
import { cn } from '@/lib/utils';

type Period = 'monthly' | 'yearly';

/**
 * The public Pricing page (S4.6): the plans that are on sale, a monthly / yearly switch, and what each one includes. A visitor sees the
 * price before signing up; choosing opens the order (bank transfer, like every payment) and goes to its payment screen. A plan the
 * visitor already has, or can move to, points at "My plan" instead, where upgrades and downgrades are handled.
 */
export function PricingView({
  plans,
  signedIn,
  current,
}: {
  plans: PricingPlan[];
  signedIn: boolean;
  /** The visitor's live plan, if any. */
  current: { code: string; listing_quota: number | null } | null;
}) {
  const t = useTranslations('pricing');
  const locale = useLocale();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>('monthly');
  const [busy, startTransition] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (plan: PricingPlan) =>
    startTransition(async () => {
      setProblem(null);
      setChosen(plan.id);
      const res = await subscribeAction({ planId: plan.id, billingPeriod: period });
      if (res.error) {
        const key = planErrorKey(res.error);
        setProblem(t.has(key as never) ? t(key as never) : t('errors.generic'));
        setChosen(null);
        return;
      }
      router.push(`/dashboard/orders/${res.data.id}`);
    });

  return (
    <div className="space-y-8">
      <div role="group" aria-label={t('periodLabel')} className="mx-auto flex w-fit gap-1 rounded-full border border-border bg-card p-1">
        {(['monthly', 'yearly'] as const).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={period === p}
            onClick={() => setPeriod(p)}
            className={cn(
              'rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
              period === p ? 'bg-brand-light text-brand-text' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(p)}
          </button>
        ))}
      </div>

      {problem && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      <ul className="grid gap-5 md:grid-cols-3">
        {plans.map((plan) => {
          const price = plan.prices[period];
          const saving = period === 'yearly' ? yearlySavingPercent(plan.prices.monthly?.amount, plan.prices.yearly?.amount) : null;
          const kind = changeKind(current ? { plan: { code: current.code, listing_quota: current.listing_quota } } : null, plan);
          const name = locale === 'am' ? plan.name_am : plan.name_en;
          const credits = plan.monthly_boost_credits;
          const creditLines = [
            credits.premium > 0 ? t('premium', { count: credits.premium }) : null,
            credits.featured > 0 ? t('featured', { count: credits.featured }) : null,
            credits.refresh > 0 ? t('refresh', { count: credits.refresh }) : null,
          ].filter((line): line is string => line !== null);
          const features = [
            t('listings', { count: plan.listing_quota }),
            t('stayLive'),
            plan.analytics ? t('analytics') : null,
            plan.priority_support ? t('support') : null,
            plan.badge ? t('memberBadge') : null,
          ].filter((line): line is string => line !== null);

          return (
            <li key={plan.id} className="flex flex-col rounded-2xl border border-border bg-card p-5 shadow-sm" aria-labelledby={`plan-${plan.code}`}>
              <div className="flex items-center justify-between gap-2">
                <h2 id={`plan-${plan.code}`} className="text-lg font-semibold">{name}</h2>
                {plan.badge && <StatusBadges badges={[plan.badge]} size="sm" />}
              </div>
              {!plan.allowed_account_types.includes('individual') && <p className="mt-1 text-xs text-muted-foreground">{t('forAgencies')}</p>}

              <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5">
                {price ? (
                  <>
                    <span className="text-3xl font-bold tabular-nums">{birr(price.amount)}</span>
                    <span className="text-sm text-muted-foreground">ETB {period === 'monthly' ? t('perMonth') : t('perYear')}</span>
                  </>
                ) : (
                  <span className="text-base font-medium text-muted-foreground">{t('priceNotSet')}</span>
                )}
              </p>
              {saving !== null && <p className="mt-1 text-sm font-medium text-brand-text">{t('save', { percent: saving })}</p>}

              <ul className="mt-4 space-y-2 text-sm">
                {features.map((f) => (
                  <li key={f} className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-text" /><span>{f}</span></li>
                ))}
              </ul>
              <div className="mt-4 border-t border-border pt-3 text-sm">
                <p className="flex items-center gap-1.5 font-medium"><Sparkles aria-hidden className="size-4 text-brand-text" />{t('credits')}</p>
                <p className="mt-1 text-muted-foreground">{creditLines.length ? creditLines.join(' · ') : t('noCredits')}</p>
              </div>

              <div className="mt-auto pt-5">
                {kind === 'current' ? (
                  <Link href="/dashboard/plan" className={cn(buttonVariants({ variant: 'outline', size: 'md' }), 'w-full')}>{t('current')}</Link>
                ) : kind ? (
                  <Link href="/dashboard/plan" className={cn(buttonVariants({ variant: 'outline', size: 'md' }), 'w-full')}>
                    {kind === 'upgrade' ? t('upgrade') : t('downgrade')}
                  </Link>
                ) : !price ? (
                  <Button type="button" variant="outline" size="md" className="w-full" disabled>{t('unavailable')}</Button>
                ) : signedIn ? (
                  <Button type="button" size="md" className="w-full" disabled={busy} onClick={() => choose(plan)}>
                    {busy && chosen === plan.id ? t('chooseBusy') : t('choose', { plan: name })}
                  </Button>
                ) : (
                  <Link href="/?signin=1&redirect=/pricing" className={cn(buttonVariants({ size: 'md' }), 'w-full')}>{t('signIn')}</Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <section aria-labelledby="pricing-how" className="rounded-2xl border border-border bg-card/60 p-5">
        <h2 id="pricing-how" className="text-base font-semibold">{t('howTitle')}</h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>{t('how1')}</li>
          <li>{t('how2')}</li>
          <li>{t('how3')}</li>
        </ol>
      </section>
    </div>
  );
}
