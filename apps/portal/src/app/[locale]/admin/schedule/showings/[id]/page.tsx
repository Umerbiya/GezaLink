import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getShowingWorkspace } from '@Gezalink/api/actions/showings';

import { ShowingExecution } from '@/components/schedule/ShowingExecution';

export const metadata = { title: 'Showing | Gezalink Portal' };

/**
 * The field showing screen. Opened to every role that can be an executor; the
 * controls inside render only for the assigned executor (`isExecutor`), and the
 * SQL refuses anyone else. A viewer outside the showing's scope gets a 404, so an
 * id cannot be probed.
 */
export default async function ShowingExecutionPage({ params }: { params: { id: string } }) {
  const { id } = await params;
  const res = await getShowingWorkspace(id);
  if (res.error?.message === 'showing_not_found') notFound();
  if (res.error?.code === 'FORBIDDEN') redirect('/admin');
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load this showing: {res.error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href="/admin/schedule" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> My Calendar
      </Link>
      <h1 className="text-xl font-bold tracking-tight text-foreground">Showing</h1>
      <ShowingExecution showing={res.data} />
    </div>
  );
}
