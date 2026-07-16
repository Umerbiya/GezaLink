import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import { getFieldContext, getFieldSchedule, getScheduleReps } from '@Gezalink/api';

import { ScheduleMonth } from '@/components/subcity/schedule-month';

export const metadata = { title: 'Schedule | Gezalink Portal' };

const pad = (n: number) => String(n).padStart(2, '0');

export default async function SchedulePage({ searchParams }: { searchParams: { month?: string; user?: string } }) {
  const { month: monthParam, user } = await searchParams;
  const now = new Date();
  const [y, m] = monthParam?.match(/^(\d{4})-(\d{2})$/)
    ? [Number(monthParam.slice(0, 4)), Number(monthParam.slice(5, 7)) - 1]
    : [now.getFullYear(), now.getMonth()];

  const from = `${y}-${pad(m + 1)}-01`;
  const to = `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`;

  const [{ data: slots }, { data: ctx }, { data: reps }] = await Promise.all([
    getFieldSchedule(from, to, user),
    getFieldContext(),
    getScheduleReps(),
  ]);

  const selectedRep = user ? (reps ?? []).find((r) => r.id === user) ?? null : null;
  // When viewing another rep, surface THEIR block state; otherwise the actor's own.
  const blocked = selectedRep ? selectedRep.blocked : ctx?.blocked_from_showings ?? false;

  const canReport = ctx?.role === 'city_admin' || ctx?.role === 'super_admin';

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Showing Schedule</h1>
          <p className="text-sm text-muted-foreground">
            {selectedRep ? `Viewing ${selectedRep.name}'s calendar.` : 'Tap a day to manage its slots and showings.'}
          </p>
        </div>
        {canReport && (
          <Link
            href="/dashboard/schedule/report"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted"
          >
            <BarChart3 className="h-4 w-4" /> Report
          </Link>
        )}
      </div>
      <ScheduleMonth
        year={y}
        month={m}
        slots={slots ?? []}
        blocked={blocked}
        reps={reps ?? []}
        selectedRepId={selectedRep ? user ?? null : null}
      />
    </div>
  );
}
