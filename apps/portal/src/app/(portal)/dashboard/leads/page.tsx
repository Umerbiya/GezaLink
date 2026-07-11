import { getLeads, getMyProfile } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { LeadsTable } from '@/components/leads/LeadsTable';

export const metadata = { title: 'Leads | Gezalink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
  };
}

export default async function LeadsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: leads, error } = await getLeads({ status: resolved.status });

  const { data: profile } = await getMyProfile();

  if (error || !leads || !profile) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load leads: {(error as any)?.message ?? 'Unknown error'}</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeadsTable initialLeads={leads} adminProfileId={profile.id} />
    </div>
  );
}
