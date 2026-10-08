import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { getShowingWorkspace } from '@Gezalink/api/actions/showings';

import { ShowingExecution } from '@/components/schedule/ShowingExecution';
import { ShowingDetail } from '@/components/showings/ShowingDetail';

export const metadata = { title: 'Showing | Gezalink Portal' };

interface PageProps {
  params: Promise<{ showingId: string }>;
}

/**
 * `/admin/showings/[id]` — the oversight view of one showing. When the viewer is the
 * assigned executor the field controls are right here too (the same component the
 * phone-width field screen renders), so an advisor or admin who opens a showing they
 * are running does not have to find a second page. Everyone else reads it, and acts
 * only through the matrix-gated Manage panel. A showing outside the viewer's scope
 * is a 404, so an id cannot be probed.
 */
export default async function ShowingDetailPage({ params }: PageProps) {
  const { showingId } = await params;
  const res = await getShowingWorkspace(showingId);
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error?.code === 'FORBIDDEN') redirect('/admin');
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load this showing: {res.error?.message}</div>;
  }
  const showing = res.data;

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <Link href="/admin/showings" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Showings
      </Link>
      {showing.isExecutor ? <ShowingExecution showing={showing} /> : null}
      <ShowingDetail showing={showing} />
    </div>
  );
}
