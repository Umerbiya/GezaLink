import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { getMyShowingsToConduct, getShowings } from '@Gezalink/api/actions/showings';

import { MyShowingsToConduct } from '@/components/schedule/MyShowingsToConduct';
import { parseShowingStatus } from '@/components/showings/showing-meta';
import { ShowingsOversight } from '@/components/showings/ShowingsOversight';

export const metadata = { title: 'Showings | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<{ status?: string }>;
}

/**
 * Showing oversight, scoped by the permission matrix (`getShowings`): an advisor
 * sees showings on their own requirements and ones they are executing, a SubCity
 * Admin their sub-city's, a City Admin their city's. Above the list, the showings
 * the viewer is assigned to *conduct* — the same list for every role.
 */
export default async function ShowingsPage({ searchParams }: PageProps) {
  const { status } = await searchParams;
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  const filter = parseShowingStatus(status);
  const [list, mine] = await Promise.all([getShowings({ status: filter }), getMyShowingsToConduct()]);

  if (list.error?.code === 'FORBIDDEN') redirect('/admin');
  if (list.error || !list.data) {
    return <div className="p-6 text-destructive">Failed to load showings: {list.error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Showings</h1>
        <p className="text-sm text-muted-foreground">Who is running each visit, and what came of it.</p>
      </div>
      {mine.data && mine.data.length > 0 ? (
        <div className="max-w-2xl"><MyShowingsToConduct showings={mine.data} /></div>
      ) : null}
      <ShowingsOversight showings={list.data} status={filter} viewerId={actor.id} />
    </div>
  );
}
