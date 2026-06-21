import { getShowings } from '@kiraylink/api';
import { notFound } from 'next/navigation';
import { ShowingsTable } from '@/components/showings/ShowingsTable';

export const metadata = { title: 'Showing Requests | KirayLink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
  };
}

export default async function ShowingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: showings, error } = await getShowings({ status: resolved.status });

  if (error || !showings) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-zinc-500">Failed to load showings: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ShowingsTable showings={showings} />
    </div>
  );
}
