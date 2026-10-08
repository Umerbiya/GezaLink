'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarCheck, ChevronRight } from 'lucide-react';
import { getTenantShowings, type TenantShowing } from '@Gezalink/api/public/showings';
import { coarseStatus, toRawStatus, isShowingExpired } from '@/lib/appointment-status';
import { Link } from '@/i18n/navigation';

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
 * Today's Viewing banner (E8) — the tenant's next viewing within 24h, on the
 * browse feed. A client island so guest browsing stays network-free: it only
 * fetches session-scoped showings after mount, and renders nothing for guests
 * (the action returns an auth error) or when no viewing is imminent.
 */
export function NextViewingBanner() {
  const t = useTranslations('common');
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

  if (!found) return null;
  const { viewing, now } = found;

  return (
    <Link
      href={`/appointments/${viewing.id}`}
      className="flex items-center gap-3 rounded-2xl border border-brand/20 bg-brand/[0.06] p-4 transition-colors hover:bg-brand/10"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-brand/15">
        <CalendarCheck className="size-5 text-brand" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-bold uppercase tracking-wider text-brand">
          {whenLabel(t, viewing.scheduled_at as string, now)}
        </span>
        <span className="mt-0.5 block truncate text-sm font-semibold text-foreground">
          {viewing.listing.title}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}
