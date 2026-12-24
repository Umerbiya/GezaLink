'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, CalendarClock, CheckCircle2, Hourglass } from 'lucide-react';
import {
  cancelSubscriptionAction,
  downgradeSubscriptionAction,
  renewSubscriptionAction,
  upgradeSubscriptionAction,
} from '@Gezalink/api/modules/billing/actions';
import type { MyPlan, PricingPlan } from '@Gezalink/api/modules/billing';
import { Link, useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { StatusBadges } from '@/components/badges/trust-badges';
import { birr } from '@/lib/posting-fee';
import { changeKind, daysLeft, planErrorKey, planState, usagePercent } from '@/lib/plan';
import { cn } from '@/lib/utils';

/** A usage bar with its numbers as text, so the meaning never rests on the bar's colour alone. */
function Bar({ percent, label }: { percent: number; label: string }) {
  return (
    <div role="img" aria-label={label} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className={cn('h-full rounded-full', percent >= 100 ? 'bg-danger-text' : 'bg-brand-text')} style={{ width: `${percent}%` }} />
    </div>
  );
}

/**
 * "My plan" (S4.6): the state of the plan, what has been used (listing places and this month's boost credits), when it renews and what
 * is waiting to be paid, the other plans to move to, how to stop renewing, and the payments so far. Every action is the subscriber's
 * own and ends in a refresh, so the page always shows what the server now says.
 */
export function PlanView({ plan: data, plans, feesCharged }: { plan: MyPlan; plans: PricingPlan[]; feesCharged: boolean }) {
  const t = useTranslations('plan');
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const sub = data.subscription;
  const state = planState(sub);
  const fmt = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
  const name = (p: { name_en: string; name_am: string }) => (locale === 'am' ? p.name_am : p.name_en);

  const run = (call: () => Promise<{ error: { code?: string; message?: string } | null; data?: unknown }>, then?: (data: unknown) => void) =>
    start(async () => {
      setProblem(null);
      const res = await call();
      if (res.error) {
        const key = planErrorKey(res.error);
        setProblem(t.has(key as never) ? t(key as never) : t('errors.generic'));
        return;
      }
      setConfirmingCancel(false);
      if (then) then(res.data);
      else router.refresh();
    });

  if (!sub || state === 'ended') {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{t('title')}</h1>
        <Alert role="status">
          <CalendarClock aria-hidden />
          <AlertTitle>{state === 'ended' ? t('ended.title') : t('none.title')}</AlertTitle>
          <AlertDescription>
            {state === 'ended' && sub?.ended_at ? t('ended.body', { date: fmt(sub.ended_at) }) : feesCharged ? `${t('none.body')} ${t('none.postingFee')}` : t('none.body')}
          </AlertDescription>
        </Alert>
        {data.open_order && (
          <Link href={`/dashboard/orders/${data.open_order.id}`} className={buttonVariants({ variant: 'outline', size: 'md' })}>
            {t('openOrder.open', { reference: data.open_order.reference })}
          </Link>
        )}
        <Link href="/pricing" className={buttonVariants({ size: 'md' })}>{t('seePlans')}</Link>
        <Payments data={data} fmt={fmt} />
      </div>
    );
  }

  const usage = data.usage;
  const others = plans.filter((p) => p.code !== sub.plan.code && changeKind({ plan: sub.plan }, p));
  const upgrades = others.filter((p) => changeKind({ plan: sub.plan }, p) === 'upgrade' && p.prices[sub.billing_period]);
  const downgrades = others.filter((p) => changeKind({ plan: sub.plan }, p) === 'downgrade' && p.prices[sub.billing_period]);
  const statusIcon = state === 'past_due' ? AlertTriangle : state === 'cancelling' ? Hourglass : CheckCircle2;
  const StatusIcon = statusIcon;
  const renewal = data.renewal_order;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{t('title')}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{name(sub.plan)}</span>
            <span aria-hidden>·</span>
            <span>{t(`billing.${sub.billing_period}`)}</span>
            {state === 'active' || state === 'cancelling' ? <StatusBadges badges={sub.plan.badge ? [sub.plan.badge] : []} size="sm" /> : null}
          </p>
        </div>
        <p className="text-sm font-medium" data-state={state}>{t(`status.${state === 'cancelling' ? 'cancelling' : state === 'past_due' ? 'past_due' : 'active'}`)}</p>
      </header>

      {problem && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      {state === 'past_due' && sub.grace_until && (
        <Alert variant="destructive" role="status">
          <StatusIcon aria-hidden />
          <AlertTitle>{t('pastDue.title')}</AlertTitle>
          <AlertDescription>{t('pastDue.body', { date: fmt(sub.grace_until) })}</AlertDescription>
        </Alert>
      )}
      {state === 'cancelling' && (
        <Alert role="status">
          <StatusIcon aria-hidden />
          <AlertTitle>{t('cancelling.title')}</AlertTitle>
          <AlertDescription>{t('cancelling.body', { date: fmt(sub.current_period_end) })}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="plan-renewal" className="rounded-2xl border border-border bg-card p-5">
        <h2 id="plan-renewal" className="text-base font-semibold">{t('renewal.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {state === 'cancelling'
            ? t('endsOn', { date: fmt(sub.current_period_end), days: daysLeft(sub.current_period_end) })
            : t('renewsOn', { date: fmt(sub.current_period_end), days: daysLeft(sub.current_period_end) })}
        </p>
        {sub.pending_plan && (
          <p className="mt-2 text-sm">
            {t('change.pending', { plan: name(sub.pending_plan), date: fmt(sub.pending_plan.at) })}{' '}
            <Button type="button" variant="link" size="sm" disabled={pending} onClick={() => run(() => downgradeSubscriptionAction({ planId: null }))}>{t('change.undo')}</Button>
          </p>
        )}
        {state !== 'cancelling' && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {renewal ? (
              <>
                <Link href={`/dashboard/orders/${renewal.id}`} className={buttonVariants({ size: 'md' })}>{t('renewal.pay')}</Link>
                <span className="text-sm text-muted-foreground">
                  {t('renewal.order', { reference: renewal.reference })} · {birr(renewal.total)} ETB · {t(`renewal.${renewal.status}` as never)}
                </span>
              </>
            ) : (
              <Button type="button" size="md" disabled={pending} onClick={() => run(() => renewSubscriptionAction(), (order) => router.push(`/dashboard/orders/${(order as { id: string }).id}`))}>
                {pending ? t('renewal.busy') : t('renewal.renewNow')}
              </Button>
            )}
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">{t('renewal.note')}</p>
      </section>

      {data.open_order && (
        <Alert role="status">
          <Hourglass aria-hidden />
          <AlertTitle>{t('openOrder.title')}</AlertTitle>
          <AlertDescription>
            <Link href={`/dashboard/orders/${data.open_order.id}`} className="font-medium underline underline-offset-4">{t('openOrder.open', { reference: data.open_order.reference })}</Link>
          </AlertDescription>
        </Alert>
      )}

      {usage && (
        <section aria-labelledby="plan-usage" className="rounded-2xl border border-border bg-card p-5">
          <h2 id="plan-usage" className="text-base font-semibold">{t('usage.title')}</h2>
          <div className="mt-3">
            <p className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{t('usage.listings')}</span>
              <span className="text-muted-foreground">{t('usage.of', { used: usage.listings_used, quota: usage.listing_quota })}</span>
            </p>
            <div className="mt-1.5"><Bar percent={usagePercent(usage.listings_used, usage.listing_quota)} label={t('usage.of', { used: usage.listings_used, quota: usage.listing_quota })} /></div>
            {state !== 'past_due' && <p className="mt-1 text-xs text-muted-foreground">{t('usage.free', { count: usage.slots_available })}</p>}
          </div>
          <div className="mt-5">
            <p className="text-sm font-medium">{t('usage.credits')}</p>
            <ul className="mt-2 grid gap-2 sm:grid-cols-3">
              {(['premium', 'featured', 'refresh'] as const).map((kind) => {
                const c = usage.credits[kind];
                return (
                  <li key={kind} className="rounded-xl bg-muted/50 p-3 text-sm">
                    <p className="font-medium">{t(`usage.${kind}`)}</p>
                    <p className="mt-0.5 tabular-nums">{c.count > 0 ? t('usage.left', { count: c.count }) : t('usage.none')}</p>
                    {c.count > 0 && c.expires_at && <p className="text-xs text-muted-foreground">{t('usage.expires', { date: fmt(c.expires_at) })}</p>}
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">{t('usage.creditsNote')}</p>
          </div>
        </section>
      )}

      {state !== 'past_due' && (
        <section aria-labelledby="plan-change" className="rounded-2xl border border-border bg-card p-5">
          <h2 id="plan-change" className="text-base font-semibold">{t('change.title')}</h2>
          {upgrades.length === 0 && downgrades.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{t('change.none')}</p>}
          {upgrades.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-medium">{t('change.upgradeTitle')}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t('change.upgradeNote')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {upgrades.map((p) => (
                  <Button key={p.id} type="button" size="md" disabled={pending} onClick={() => run(() => upgradeSubscriptionAction({ planId: p.id }), (order) => router.push(`/dashboard/orders/${(order as { id: string }).id}`))}>
                    {t('change.upgrade', { plan: name(p) })} · {birr(p.prices[sub.billing_period]!.amount)} ETB
                  </Button>
                ))}
              </div>
            </div>
          )}
          {downgrades.length > 0 && !sub.pending_plan && (
            <div className="mt-4">
              <h3 className="text-sm font-medium">{t('change.downgradeTitle')}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t('change.downgradeNote')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {downgrades.map((p) => (
                  <Button key={p.id} type="button" variant="outline" size="md" disabled={pending} onClick={() => run(() => downgradeSubscriptionAction({ planId: p.id }))}>
                    {t('change.downgrade', { plan: name(p) })}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="plan-cancel" className="rounded-2xl border border-border bg-card p-5">
        <h2 id="plan-cancel" className="text-base font-semibold">{t('cancel.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('cancel.body')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {state === 'cancelling' ? (
            <Button type="button" variant="outline" size="md" disabled={pending} onClick={() => run(() => cancelSubscriptionAction({ cancel: false }))}>{t('cancel.undo')}</Button>
          ) : confirmingCancel ? (
            <>
              <Button type="button" variant="destructive" size="md" disabled={pending} onClick={() => run(() => cancelSubscriptionAction({ cancel: true }))}>{t('cancel.confirm')}</Button>
              <Button type="button" variant="outline" size="md" disabled={pending} onClick={() => setConfirmingCancel(false)}>{t('cancel.keep')}</Button>
            </>
          ) : (
            <Button type="button" variant="outline" size="md" onClick={() => setConfirmingCancel(true)}>{t('cancel.action')}</Button>
          )}
        </div>
      </section>

      <Payments data={data} fmt={fmt} />
    </div>
  );
}

function Payments({ data, fmt }: { data: MyPlan; fmt: (iso: string) => string }) {
  const t = useTranslations('plan');
  return (
    <section aria-labelledby="plan-payments" className="rounded-2xl border border-border bg-card p-5">
      <h2 id="plan-payments" className="text-base font-semibold">{t('payments.title')}</h2>
      {data.payments.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('payments.empty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {data.payments.map((p) => (
            <li key={`${p.order_id}-${p.action}-${p.period_from}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div>
                <p className="font-medium">{t(`payments.action.${p.action}`)} · {birr(p.total)} ETB</p>
                <p className="text-xs text-muted-foreground">{t('payments.period', { from: fmt(p.period_from), to: fmt(p.period_to) })}</p>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>{t(`payments.status.${p.status}` as never)}</span>
                <Link href={`/dashboard/orders/${p.order_id}`} className="font-medium text-brand-text underline underline-offset-4">{t('payments.order', { reference: p.reference })}</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {t('payments.note')}{' '}
        <Link href="/dashboard/invoices" className="font-medium text-brand-text underline underline-offset-4">{t('payments.invoicesLink')}</Link>
      </p>
    </section>
  );
}
