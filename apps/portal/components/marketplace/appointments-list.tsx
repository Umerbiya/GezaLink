'use client';

import { useMemo, useState } from 'react';
import { Calendar, Clock, MapPin, ChevronRight, AlertTriangle } from 'lucide-react';
import type { TenantShowing } from '@Gezalink/api/public/showings';
import {
  type AppointmentFilter,
  emptyCopy,
  matchesAppointmentFilter,
  showingDisplayStage,
} from '@/lib/appointment-status';
import { cn, formatViewingDate, formatViewingTime } from '@/lib/utils';
import { Link } from '@/i18n/navigation';

const FILTERS: { key: AppointmentFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'expired', label: 'Expired' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

function AppointmentRow({ showing }: { showing: TenantShowing }) {
  const stage = showingDisplayStage(showing);
  const StageIcon = stage.icon;

  return (
    <Link
      href={`/appointments/${showing.id}`}
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 transition-shadow hover:shadow-md"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-light text-brand">
        <StageIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{showing.listing.title}</p>
          <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', stage.className)}>
            {stage.label}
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
  const [filter, setFilter] = useState<AppointmentFilter>('all');

  const counts = useMemo(() => {
    const c: Record<AppointmentFilter, number> = { all: 0, upcoming: 0, expired: 0, completed: 0, cancelled: 0 };
    for (const f of FILTERS) c[f.key] = initialItems.filter((s) => matchesAppointmentFilter(s, f.key)).length;
    return c;
  }, [initialItems]);

  const visible = useMemo(
    () => initialItems.filter((s) => matchesAppointmentFilter(s, filter)),
    [initialItems, filter],
  );

  if (initialError) {
    return (
      <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
        <AlertTriangle className="size-9 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">Couldn’t load your viewings</p>
        <p className="mt-1 text-xs text-muted-foreground">Please refresh the page and try again.</p>
      </div>
    );
  }

  const copy = emptyCopy[filter];

  return (
    <div className="mt-6">
      {/* Filter tabs */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
              filter === f.key
                ? 'bg-brand text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:text-foreground',
            )}
          >
            {f.label}
            <span
              className={cn(
                'rounded-full px-1.5 text-xs font-semibold',
                filter === f.key ? 'bg-white/20' : 'bg-background/70',
              )}
            >
              {counts[f.key]}
            </span>
          </button>
        ))}
      </div>

      {/* List */}
      {visible.length === 0 ? (
        <div className="mt-4 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-brand-light text-brand">
            <Calendar className="size-5" />
          </span>
          <p className="mt-3 text-sm font-semibold">{copy.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{copy.hint}</p>
        </div>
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
