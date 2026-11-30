'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarCheck, ChevronRight } from 'lucide-react';
import { getTenantShowings, type TenantShowing } from '@Gezalink/api/public/showings';
import { coarseStatus, toRawStatus, isShowingExpired } from '@/lib/appointment-status';
import { Link } from '@/i18n/navigation';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Soonest still-pending viewing with a future scheduled time. */
function nextViewing(showings: TenantShowing[], now: number): TenantShowing | null {
  return showings
    .filter(
      (s) =>
        coarseStatus(toRawStatus(s.status)) === 'upcoming' &&
        !isShowingExpired(s) &&
        s.scheduled_at != null &&
        new Date(s.scheduled_at).getTime() > now,
    )
    .sort((a, b) => new Date(a.scheduled_at as string).getTime() - new Date(b.scheduled_at as string).getTime())[0] ?? null;
}

function whenLabel(
  t: ReturnType<typeof useTranslations<'common'>>,
  scheduledAt: string,
  now: number,
): string {
  const ms = new Date(scheduledAt).getTime() - now;
  const isToday = new Date(scheduledAt).toDateString() === new Date(now).toDateString();
  if (isToday) {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    return minutes < 60
      ? t('viewingTodayMinutes', { minutes })
      : t('viewingTodayHours', { hours: Math.round(minutes / 60) });
  }
  return t('viewingTomorrow');
}

/**
 * The tenant's next viewing within 24h (E8). A client-side fetch after mount, so guest browsing
 * stays network-free: guests (the action returns an auth error) and tenants with nothing imminent
 * get `null`.
 */
export function useNextViewing(): { viewing: TenantShowing; now: number } | null {
  // `now` is captured with the viewing (when it was fetched) so render stays pure.
  const [found, setFound] = useState<{ viewing: TenantShowing; now: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTenantShowings()
      .then((res) => {
        if (cancelled || res.error || !res.data) return;
        const now = Date.now();
        const next = nextViewing(res.data, now);
        if (next && new Date(next.scheduled_at as string).getTime() - now < DAY_MS) setFound({ viewing: next, now });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return found;
}

export function NextViewingItem({ viewing, now }: { viewing: TenantShowing; now: number }) {
  const t = useTranslations('common');
  return (
    <Item
      variant="outline"
      className="border-brand/25 bg-brand/[0.06] hover:bg-brand/10"
      render={<Link href={`/appointments/${viewing.id}`} />}
    >
      <ItemMedia variant="icon" className="size-10 rounded-full bg-brand/15 text-brand-text">
        <CalendarCheck aria-hidden />
      </ItemMedia>
      <ItemContent>
        <ItemDescription className="text-[11px] font-bold uppercase tracking-wider text-brand-text">
          {whenLabel(t, viewing.scheduled_at as string, now)}
        </ItemDescription>
        <ItemTitle className="text-foreground">{viewing.listing.title}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
      </ItemActions>
    </Item>
  );
}
