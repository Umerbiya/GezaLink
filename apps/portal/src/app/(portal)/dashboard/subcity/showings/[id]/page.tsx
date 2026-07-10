import { getFieldShowing } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ShowingExecution } from '@/components/subcity/showing-execution';

export const metadata = { title: 'Showing | Gezalink Portal' };

export default async function ShowingExecutionPage({ params }: { params: { id: string } }) {
  const { id } = await params;
  const { data: showing, error } = await getFieldShowing(id);
  if (error || !showing) notFound();

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href="/dashboard/subcity/schedule" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Schedule
      </Link>
      <h1 className="text-xl font-bold tracking-tight text-foreground">Showing</h1>
      <ShowingExecution showing={showing as never} />
    </div>
  );
}
