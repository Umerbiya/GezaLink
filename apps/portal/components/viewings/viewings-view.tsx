'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarDays } from 'lucide-react';
import type { ViewingView } from '@Gezalink/api/modules/engagement';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatDay, groupKey } from '@/lib/viewings';
import { ViewingCard } from './viewing-card';

export type ViewingsBox = 'made' | 'received';
export type ViewingsFilter = 'all' | 'open' | 'done' | 'closed';

const FILTERS: readonly ViewingsFilter[] = ['all', 'open', 'done', 'closed'];

/**
 * "My viewings" (`made`: the seeker's) and the lister's calendar list (`received`). The open list is already in time order (soonest first),
 * so it is grouped by the day of the viewing, the way a calendar reads; the other tabs are the most recently moved first, flat. The filter
 * is a link (`?status=`), so the server renders each tab and a back button works.
 */
export function ViewingsView({ box, filter, viewings }: { box: ViewingsBox; filter: ViewingsFilter; viewings: ViewingView[] }) {
  const t = useTranslations('viewings');
  const locale = useLocale();
  const base = box === 'made' ? '/viewings' : '/viewings/received';

  const days = useMemo(() => {
    if (filter !== 'open') return null;
    const byDay = new Map<string, ViewingView[]>();
    for (const v of viewings) {
      const k = groupKey(v);
      byDay.set(k, [...(byDay.get(k) ?? []), v]);
    }
    return [...byDay.entries()];
  }, [filter, viewings]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t(`${box}.title`)}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(`${box}.subtitle`)}</p>
      </header>

      <nav aria-label={t('tabs.label')} className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? base : `${base}?status=${f}`}
            aria-current={f === filter ? 'page' : undefined}
            className={cn(buttonVariants({ variant: f === filter ? 'secondary' : 'ghost', size: 'md' }), 'font-medium')}
          >
            {t(`tabs.${f}`)}
          </Link>
        ))}
      </nav>

      {viewings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="mt-3 text-sm font-medium">{t(`${box}.empty.title`)}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(`${box}.empty.body`)}</p>
          {box === 'made' ? <Link href="/listings" className={cn(buttonVariants({ size: 'md' }), 'mt-4')}>{t('made.empty.cta')}</Link> : null}
        </div>
      ) : days ? (
        <div className="space-y-8">
          {days.map(([day, items]) => (
            <section key={day} aria-labelledby={`d-${day}`} className="space-y-3">
              <h2 id={`d-${day}`} className="text-base font-semibold">{items[0] ? formatDay((items[0].confirmed_slot ?? items[0].slots[0]!).starts_at, locale) : ''}</h2>
              <ul className="space-y-3">
                {items.map((v) => (
                  <li key={v.id}><ViewingCard viewing={v} /></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="space-y-3">
          {viewings.map((v) => (
            <li key={v.id}><ViewingCard viewing={v} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}
