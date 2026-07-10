import { getFieldContext, getFieldSchedule } from '@Gezalink/api';

import { ScheduleMonth } from '@/components/subcity/schedule-month';

export const metadata = { title: 'Schedule | Gezalink Portal' };

const pad = (n: number) => String(n).padStart(2, '0');

export default async function SchedulePage({ searchParams }: { searchParams: { month?: string } }) {
  const { month: monthParam } = await searchParams;
  const now = new Date();
  const [y, m] = monthParam?.match(/^(\d{4})-(\d{2})$/)
    ? [Number(monthParam.slice(0, 4)), Number(monthParam.slice(5, 7)) - 1]
    : [now.getFullYear(), now.getMonth()];

  const from = `${y}-${pad(m + 1)}-01`;
  const to = `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`;

  const [{ data: slots }, { data: ctx }] = await Promise.all([getFieldSchedule(from, to), getFieldContext()]);

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Showing Schedule</h1>
        <p className="text-sm text-muted-foreground">Tap a day to manage its slots and showings.</p>
      </div>
      <ScheduleMonth year={y} month={m} slots={slots ?? []} blocked={ctx?.blocked_from_showings ?? false} />
    </div>
  );
}
