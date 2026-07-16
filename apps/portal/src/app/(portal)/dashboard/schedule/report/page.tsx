import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getMyProfile, getScheduleReport } from '@Gezalink/api';

import { ScheduleReportView } from '@/components/subcity/schedule-report';

export const metadata = { title: 'Schedule Report | Gezalink Portal' };

const pad = (n: number) => String(n).padStart(2, '0');

export default async function ScheduleReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { from: fromParam, to: toParam } = await searchParams;

  const { data: actor } = await getMyProfile();
  if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) redirect('/dashboard');

  // Default window: the current calendar month.
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  const monthEnd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam ?? '') ? fromParam! : monthStart;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(toParam ?? '') ? toParam! : monthEnd;

  const { data, error } = await getScheduleReport(from, to);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-10">
      <Link href="/dashboard/schedule" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Schedule
      </Link>
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Schedule Report</h1>
        <p className="text-sm text-muted-foreground">Rep utilization and showings across your city.</p>
      </div>

      {error || !data ? (
        <p className="text-sm text-red-500">{error?.message ?? 'Unable to load the report.'}</p>
      ) : (
        <ScheduleReportView report={data} />
      )}
    </div>
  );
}
