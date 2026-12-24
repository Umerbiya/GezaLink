import { BarChart3, Lock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ListingAnalytics, ListingStatsRow } from '@Gezalink/api/modules/engagement';
import { benchmarkVerdict, COUNTER_KEYS, contactsOf, percentOf, trendMax, type ListingCounters } from '@Gezalink/core-sdk/contact';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The lister's analytics (S5.4, spec `engagement.md` §6). Counters for every lister: for each listing, how many times it was shown, opened,
 * saved, how many people asked for the phone number (counts only, never who), started a chat, made an offer or asked to view. A plan with
 * analytics adds, for the listing chosen, a 30 or 90 day trend, where the views came from (organic, Premium, Featured) and a comparison
 * with the median of similar listings. The numbers lag by up to an hour (the hourly rollup).
 */

const SUMMARY_KEYS = ['impressions', 'views', 'favorites', 'reveals', 'conversations', 'offers', 'viewings'] as const satisfies ReadonlyArray<keyof ListingCounters>;

export interface AnalyticsViewProps {
  stats: { plan_analytics: boolean; items: ListingStatsRow[] };
  /** The listing chosen (`?listing=`), if any, with its detail. */
  detail: ListingAnalytics | null;
  selectedId: string | null;
  days: 30 | 90;
  /** Are plans on sale? Off, there is no upsell: nothing to buy, and `/pricing` answers 404. */
  plansOpen: boolean;
}

export function AnalyticsView({ stats, detail, selectedId, days, plansOpen }: AnalyticsViewProps) {
  const t = useTranslations('analytics');
  const locale = useLocale();
  const n = (v: number) => new Intl.NumberFormat(locale).format(v);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold heading-1">
          <BarChart3 className="size-6 text-brand-text" aria-hidden /> {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>

      {stats.items.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <section aria-labelledby="analytics-summary" className="space-y-3">
          <h2 id="analytics-summary" className="text-lg font-semibold">{t('summaryTitle')}</h2>
          <div className="overflow-x-auto rounded-2xl border">
            <table className="w-full min-w-[40rem] text-sm">
              <caption className="sr-only">{t('summaryCaption')}</caption>
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">{t('listing')}</th>
                  {SUMMARY_KEYS.map((k) => (
                    <th key={k} scope="col" className="px-3 py-2 text-right font-medium">{t(`counters.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {stats.items.map((row) => (
                  <tr key={row.listing_id} className={cn(row.listing_id === selectedId && 'bg-brand-light/40')}>
                    <th scope="row" className="max-w-[16rem] px-3 py-2 text-left font-medium">
                      <Link
                        href={`/dashboard/analytics?listing=${row.listing_id}&days=${days}`}
                        aria-current={row.listing_id === selectedId ? 'true' : undefined}
                        className="line-clamp-2 underline-offset-4 hover:underline"
                      >
                        {row.title || t('untitled')}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground">{t(`status.${row.status}` as never)}</span>
                    </th>
                    {SUMMARY_KEYS.map((k) => (
                      <td key={k} className="px-3 py-2 text-right tabular-nums">{n(row.d30[k])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t('summaryNote')}</p>
        </section>
      )}

      {detail ? <Detail detail={detail} days={days} n={n} plansOpen={plansOpen} /> : selectedId ? null : stats.items.length > 0 ? (
        <p className="text-sm text-muted-foreground">{t('pickOne')}</p>
      ) : null}

      {plansOpen && !stats.plan_analytics && stats.items.length > 0 ? (
        <aside className="flex flex-col gap-3 rounded-2xl border bg-muted/30 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <p className="font-semibold">{t('upsellTitle')}</p>
              <p className="text-sm text-muted-foreground">{t('upsellBody')}</p>
            </div>
          </div>
          <Link href="/pricing" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('upsellCta')}</Link>
        </aside>
      ) : null}
    </div>
  );
}

function Detail({ detail, days, n, plansOpen }: { detail: ListingAnalytics; days: 30 | 90; n: (v: number) => string; plansOpen: boolean }) {
  const t = useTranslations('analytics');
  const windows = [
    { key: 'd7', label: t('windows.d7'), c: detail.totals.d7 },
    { key: 'd30', label: t('windows.d30'), c: detail.totals.d30 },
    { key: 'lifetime', label: t('windows.lifetime'), c: detail.totals.lifetime },
  ] as const;
  const conversion = percentOf(detail.totals.d30.views, detail.totals.d30.impressions);

  return (
    <section aria-labelledby="analytics-detail" className="space-y-5">
      <h2 id="analytics-detail" className="text-lg font-semibold">{detail.title || t('untitled')}</h2>

      <div className="grid gap-3 md:grid-cols-3">
        {windows.map((w) => (
          <div key={w.key} className="rounded-2xl border p-4">
            <h3 className="text-sm font-semibold">{w.label}</h3>
            <dl className="mt-2 space-y-1 text-sm">
              {COUNTER_KEYS.map((k) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t(`counters.${k}`)}</dt>
                  <dd className="font-medium tabular-nums">{n(w.c[k])}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {conversion !== null ? <p className="text-sm text-muted-foreground">{t('conversion', { percent: conversion })}</p> : null}

      {detail.trend ? <Trend detail={detail} days={days} n={n} /> : !plansOpen ? null : (
        <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">{t('trendLocked')}</p>
      )}
    </section>
  );
}

function Trend({ detail, days, n }: { detail: ListingAnalytics; days: 30 | 90; n: (v: number) => string }) {
  const t = useTranslations('analytics');
  const trend = detail.trend!;
  const maxViews = trendMax(trend.series, 'views');
  const maxImpressions = trendMax(trend.series, 'impressions');
  const total = (k: keyof ListingCounters) => trend.series.reduce((sum, p) => sum + p[k], 0);
  const sourceTotal = trend.sources.reduce((sum, s) => sum + s.views, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t('trendTitle', { days: trend.days })}</h3>
        <div className="flex gap-1" role="group" aria-label={t('rangeLabel')}>
          {([30, 90] as const).map((d) => (
            <Link
              key={d}
              href={`/dashboard/analytics?listing=${detail.listing_id}&days=${d}`}
              aria-current={d === days ? 'true' : undefined}
              className={buttonVariants({ variant: d === days ? 'default' : 'outline', size: 'sm' })}
            >
              {t('rangeDays', { days: d })}
            </Link>
          ))}
        </div>
      </div>

      <figure className="space-y-2">
        <div className="flex h-28 items-end gap-px" aria-hidden>
          {trend.series.map((p) => (
            <div key={p.day} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-px" title={`${p.day}: ${p.views} / ${p.impressions}`}>
              <div className="w-full rounded-t-sm bg-brand-text" style={{ height: `${maxViews ? Math.max((p.views / maxViews) * 70, p.views ? 2 : 0) : 0}%` }} />
              <div className="w-full bg-muted-foreground/30" style={{ height: `${maxImpressions ? Math.max((p.impressions / maxImpressions) * 28, p.impressions ? 1 : 0) : 0}%` }} />
            </div>
          ))}
        </div>
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand-text" aria-hidden /> {t('counters.views')} ({n(total('views'))})</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-muted-foreground/30" aria-hidden /> {t('counters.impressions')} ({n(total('impressions'))})</span>
        </figcaption>
        <table className="sr-only">
          <caption>{t('trendTitle', { days: trend.days })}</caption>
          <thead><tr><th scope="col">{t('day')}</th>{SUMMARY_KEYS.map((k) => <th key={k} scope="col">{t(`counters.${k}`)}</th>)}</tr></thead>
          <tbody>
            {trend.series.map((p) => (
              <tr key={p.day}><th scope="row">{p.day}</th>{SUMMARY_KEYS.map((k) => <td key={k}>{p[k]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </figure>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border p-4">
          <h3 className="text-sm font-semibold">{t('sourcesTitle')}</h3>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th scope="col" className="py-1 font-medium">{t('source')}</th><th scope="col" className="py-1 text-right font-medium">{t('counters.impressions')}</th><th scope="col" className="py-1 text-right font-medium">{t('counters.views')}</th></tr>
            </thead>
            <tbody>
              {trend.sources.map((s) => (
                <tr key={s.source}>
                  <th scope="row" className="py-1 text-left font-normal">{t(`sources.${s.source}`)}</th>
                  <td className="py-1 text-right tabular-nums">{n(s.impressions)}</td>
                  <td className="py-1 text-right tabular-nums">{n(s.views)}{sourceTotal > 0 ? <span className="ml-1 text-xs text-muted-foreground">({percentOf(s.views, sourceTotal)}%)</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-2xl border p-4">
          <h3 className="text-sm font-semibold">{t('benchmarkTitle')}</h3>
          {trend.benchmark ? (
            <>
              <p className="mt-1 text-xs text-muted-foreground">{t('benchmarkNote', { sample: trend.benchmark.sample, days: trend.days })}</p>
              <table className="mt-2 w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th scope="col" className="py-1 font-medium">{t('metric')}</th><th scope="col" className="py-1 text-right font-medium">{t('yours')}</th><th scope="col" className="py-1 text-right font-medium">{t('median')}</th><th scope="col" className="py-1 text-right font-medium">{t('verdictLabel')}</th></tr>
                </thead>
                <tbody>
                  {(['impressions', 'views', 'favorites', 'contacts'] as const).map((k) => {
                    const mine = trend.benchmark!.mine[k];
                    const median = trend.benchmark!.median[k];
                    return (
                      <tr key={k}>
                        <th scope="row" className="py-1 text-left font-normal">{k === 'contacts' ? t('contacts') : t(`counters.${k}`)}</th>
                        <td className="py-1 text-right tabular-nums">{n(mine)}</td>
                        <td className="py-1 text-right tabular-nums">{n(median)}</td>
                        <td className="py-1 text-right">{t(`verdict.${benchmarkVerdict(mine, median)}`)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">{t('benchmarkNone')}</p>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('contactsNote', { reveals: n(detail.totals.d30.reveals), chats: n(detail.totals.d30.conversations), total: n(contactsOf(detail.totals.d30)) })}</p>
    </div>
  );
}
