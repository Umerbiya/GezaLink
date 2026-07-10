import { getFieldContext, getFieldSchedule } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { DailyDetail } from '@/components/subcity/daily-detail';

export const metadata = { title: 'Daily Schedule | Gezalink Portal' };

export default async function DailyPage({ params }: { params: { date: string } }) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();

  const [{ data: slots }, { data: ctx }] = await Promise.all([getFieldSchedule(date, date), getFieldContext()]);
  const pretty = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const monthParam = `${date.slice(0, 7)}`;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href={`/dashboard/subcity/schedule?month=${monthParam}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Schedule
      </Link>
      <h1 className="text-xl font-bold tracking-tight text-foreground">{pretty}</h1>
      <DailyDetail date={date} rows={(slots ?? []) as never} blocked={ctx?.blocked_from_showings ?? false} />
    </div>
  );
}
