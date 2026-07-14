import { getFieldContext, getFieldSchedule, getScheduleReps } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { DailyDetail } from '@/components/subcity/daily-detail';

export const metadata = { title: 'Daily Schedule | Gezalink Portal' };

export default async function DailyPage({ params, searchParams }: { params: { date: string }; searchParams: { user?: string } }) {
  const { date } = await params;
  const { user } = await searchParams;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();

  const [{ data: slots }, { data: ctx }, { data: reps }] = await Promise.all([
    getFieldSchedule(date, date, user),
    getFieldContext(),
    user ? getScheduleReps() : Promise.resolve({ data: [], error: null }),
  ]);
  const pretty = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const selectedRep = user ? (reps ?? []).find((r) => r.id === user) ?? null : null;
  const monthParam = `${date.slice(0, 7)}`;
  const backHref = `/dashboard/subcity/schedule?month=${monthParam}${user ? `&user=${user}` : ''}`;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Schedule
      </Link>
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">{pretty}</h1>
        {selectedRep ? <p className="text-sm text-muted-foreground">{selectedRep.name}&apos;s calendar · read-only</p> : null}
      </div>
      <DailyDetail
        date={date}
        rows={(slots ?? []) as never}
        blocked={selectedRep ? selectedRep.blocked : ctx?.blocked_from_showings ?? false}
        readOnly={Boolean(selectedRep)}
      />
    </div>
  );
}
