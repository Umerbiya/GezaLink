'use client';

import { EmptyState } from '@/components/marketplace/page-shell';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Calendar, Clock, MapPin, ChevronRight, AlertTriangle, Headset, RotateCw } from 'lucide-react';
import type { TenantShowing } from '@Gezalink/api/public/showings';
import {
  type AppointmentFilter,
  matchesAppointmentFilter,
  showingDisplayStage,
} from '@/lib/appointment-status';
import { cn, formatViewingDate, formatViewingTime } from '@/lib/utils';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { ChoiceGroup } from '@/components/marketplace/choice-group';

const FILTERS: AppointmentFilter[] = ['all', 'upcoming', 'expired', 'completed', 'cancelled'];

function AppointmentRow({ showing }: { showing: TenantShowing }) {
  const t = useTranslations('appointments');
  const stage = showingDisplayStage(showing);
  const StageIcon = stage.icon;

  return (
    <Link
      href={`/appointments/${showing.id}`}
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 outline-none transition-shadow hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-light text-brand-text">
        <StageIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{showing.listing.title}</p>
          <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', stage.className)}>
            {t(`stage.${stage.key}.label`)}
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Calendar className="size-3.5" /> {formatViewingDate(showing.scheduled_at)}
          </span>
          <span className="flex items-center gap-1">
            <Clock className="size-3.5" /> {formatViewingTime(showing.scheduled_at)}
          </span>
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5" /> {showing.listing.subcity}
          </span>
          {showing.advisor && (
            <span className="flex items-center gap-1 text-brand-text">
              <Headset className="size-3.5" />
              {t('advisor', { name: showing.advisor.name.trim().split(/\s+/)[0] })}
            </span>
          )}
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/**
 * Tenant appointments (property viewings) with filter tabs + per-tab counts and
 * empty copy — the web mirror of mobile `appointments/index.tsx`. The full list is
 * loaded once on the server (a tenant's own showings are few); filtering is client-side.
 */
export function AppointmentsList({
  initialItems,
  initialError,
}: {
  initialItems: TenantShowing[];
  initialError: boolean;
}) {
  const t = useTranslations('appointments');
  const router = useRouter();
  const [filter, setFilter] = useState<AppointmentFilter>('all');

  const counts = useMemo(() => {
    const c: Record<AppointmentFilter, number> = { all: 0, upcoming: 0, expired: 0, completed: 0, cancelled: 0 };
    for (const f of FILTERS) c[f] = initialItems.filter((s) => matchesAppointmentFilter(s, f)).length;
    return c;
  }, [initialItems]);

  const visible = useMemo(
    () => initialItems.filter((s) => matchesAppointmentFilter(s, filter)),
    [initialItems, filter],
  );

  if (initialError) {
    return (
      <div role="alert" className="mt-8">
        <EmptyState
          icon={AlertTriangle}
          tone="danger"
          title={t('errorTitle')}
          body={t('errorBody')}
          action={
            <Button size="md" shape="pill" onClick={() => router.refresh()}>
              <RotateCw aria-hidden /> {t('retry')}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mt-6">
      {/* Filter tabs */}
      <ChoiceGroup
        pill
        aria-label={t('filterLabel')}
        value={[filter]}
        onChange={([next]) => next && setFilter(next)}
        choices={FILTERS.map((f) => ({
          value: f,
          label: (
            <>
              {t(`filter.${f}`)}
              <span
                className={cn(
                  'ms-1.5 rounded-full px-1.5 text-xs font-semibold',
                  filter === f ? 'bg-white/20' : 'bg-muted',
                )}
              >
                {counts[f]}
              </span>
            </>
          ),
        }))}
      />

      {/* List */}
      {visible.length === 0 ? (
        <EmptyState
          className="mt-4"
          icon={Calendar}
          title={t(`empty.${filter}.title`)}
          body={t(`empty.${filter}.hint`)}
        />
      ) : (
        <div className="mt-4 space-y-3">
          {visible.map((s) => (
            <AppointmentRow key={s.id} showing={s} />
          ))}
        </div>
      )}
    </div>
  );
}
