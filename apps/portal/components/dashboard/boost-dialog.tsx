'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  applyBoostAction,
  buyBoostAction,
  cancelBoostAction,
  getBoostPlanAction,
} from '@Gezalink/api/modules/billing/actions';
import { useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { BOOST_KINDS, birr, blockerCopyKey, blockerOf, errorCopyKey, optionsOf, stockOf, type BoostKind } from '@/lib/boost';

type Plan = NonNullable<Awaited<ReturnType<typeof getBoostPlanAction>>['data']>;

/**
 * "Boost this listing" (S4.5, spec monetization §4): the three products with a plain explanation and an example of where the
 * listing would appear, what the lister already holds, and for each either a spend of stock or a purchase. Nothing here decides a rule:
 * the plan comes from `getBoostPlan` (the same blockers the SQL door enforces), and a refusal is shown with its own copy.
 */
export function BoostDialog({ listing, onClose }: { listing: { id: string; title: string } | null; onClose: () => void }) {
  const t = useTranslations('boost');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const date = useCallback(
    (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }),
    [format],
  );
  const fail = useCallback(
    (error: { code?: string; message?: string } | null | undefined) => {
      const key = errorCopyKey(error);
      setProblem(t.has(key as never) ? t(key as never) : t('errors.generic'));
    },
    [t],
  );

  const load = useCallback(
    async (id: string) => {
      const res = await getBoostPlanAction(id);
      if (res.error) return fail(res.error);
      setPlan(res.data);
    },
    [fail],
  );

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- the plan is fetched when the sheet opens for a listing, and cleared when it changes */
    setPlan(null);
    setProblem(null);
    if (listing) void load(listing.id);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [listing, load]);

  const apply = (kind: BoostKind, days: number | null) => {
    if (!listing) return;
    start(async () => {
      setProblem(null);
      const res = await applyBoostAction({ listingId: listing.id, kind, durationDays: days });
      if (res.error) return fail(res.error);
      toast.success(
        kind === 'refresh' ? t('refreshed') : res.data.status === 'scheduled' ? t('appliedQueued', { date: date(res.data.starts_at) }) : t('applied'),
      );
      await load(listing.id);
      router.refresh();
    });
  };

  const buy = (productId: string) => {
    if (!listing) return;
    start(async () => {
      setProblem(null);
      const res = await buyBoostAction({ listingId: listing.id, productId });
      if (res.error) return fail(res.error);
      toast.success(t('bought'));
      router.push(`/dashboard/orders/${res.data.id}`);
    });
  };

  const cancel = (boostId: string) =>
    start(async () => {
      setProblem(null);
      const res = await cancelBoostAction(boostId);
      if (res.error) return fail(res.error);
      toast.success(t('cancelled', { days: res.data.days_credited }));
      if (listing) await load(listing.id);
      router.refresh();
    });

  const running = plan?.boosts.filter((b) => b.status === 'active' || b.status === 'scheduled') ?? [];

  return (
    <Dialog open={listing !== null} onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent closeLabel={t('close')} className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{listing ? t('intro', { title: listing.title }) : ''}</DialogDescription>
        </DialogHeader>

        {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
        {!plan && !problem && <div className="space-y-3" aria-label={t('loading')} aria-busy><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>}

        {plan && !plan.boostable && running.length === 0 && (
          <Alert role="status"><AlertDescription>{t('notLive')}</AlertDescription></Alert>
        )}

        {plan && running.length > 0 && (
          <section aria-label={t('running')} className="space-y-2">
            <h3 className="text-sm font-semibold">{t('running')}</h3>
            <ul className="space-y-2">
              {running.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={b.kind === 'featured' ? 'warning' : 'muted'} size="lg">{t(`${b.kind}.name` as never)}</Badge>
                    <span className="text-sm text-muted-foreground">
                      {b.status === 'scheduled' ? t('startsOn', { date: date(b.starts_at) }) : b.ends_at ? t('until', { date: date(b.ends_at) }) : ''}
                    </span>
                  </div>
                  <Button variant="outline" size="sm" disabled={pending} onClick={() => cancel(b.id)}>{t('cancel')}</Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {plan && plan.boostable && BOOST_KINDS.map((kind) => {
          const block = blockerOf(plan.blockers, kind);
          const stock = stockOf(plan.stock, kind);
          const options = optionsOf(plan.options, kind);
          return (
            <section key={kind} aria-labelledby={`boost-${kind}`} className="space-y-3 rounded-2xl border border-border p-4" data-boost-kind={kind}>
              <div>
                <h3 id={`boost-${kind}`} className="text-base font-semibold">{t(`${kind}.name` as never)}</h3>
                <p className="mt-1 text-sm text-foreground">{t(`${kind}.what` as never)}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t(`${kind}.example` as never)}</p>
              </div>

              {block ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {t(blockerCopyKey(block.blocker!) as never, { date: block.next_at ? date(block.next_at) : '' } as never)}
                </p>
              ) : (
                <div className="space-y-2">
                  {stock.map((s) => (
                    <div key={`${s.kind}-${s.duration_days}`} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm">{s.duration_days ? t('days', { count: s.duration_days }) : t('pack', { count: 1 })} · {t('inStock', { count: s.count })}</span>
                      <Button size="sm" disabled={pending} onClick={() => apply(kind, s.duration_days)}>
                        {s.duration_days ? t('useDays', { days: s.duration_days, count: s.count }) : t('use')}
                      </Button>
                    </div>
                  ))}
                  {stock.length === 0 && options.length === 0 && <p className="text-sm text-muted-foreground">{t('notOnSale')}</p>}
                </div>
              )}

              {options.length > 0 && !block && (
                <ul className="space-y-2 border-t border-border pt-3">
                  {options.map((o) => (
                    <li key={o.product_id} className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm">
                        <div className="font-medium">
                          {o.duration_days ? t('days', { count: o.duration_days }) : t('pack', { count: o.pack_size ?? 1 })}
                        </div>
                        <div className="text-muted-foreground">{t('price', { price: birr(o.total) })}</div>
                        {kind === 'featured' && o.starts_at && (
                          <div className="text-muted-foreground">{o.queued ? t('queuedNote', { date: date(o.starts_at) }) : t('startsNow')}</div>
                        )}
                      </div>
                      <Button variant="outline" size="sm" disabled={pending} onClick={() => buy(o.product_id)} lang={locale}>
                        {t('buy', { price: birr(o.total) })}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </DialogContent>
    </Dialog>
  );
}
