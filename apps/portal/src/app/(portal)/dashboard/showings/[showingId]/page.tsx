import { getShowingDetail } from '@kiraylink/api';
import { notFound } from 'next/navigation';
import { ShowingDetail } from '@/components/showings/ShowingDetail';

interface PageProps {
  params: { showingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Showing Detail | KirayLink Portal` };
}

export default async function ShowingDetailPage({ params }: PageProps) {
  const resolved = await params;
  const { data: showing, error } = await getShowingDetail(resolved.showingId);

  if (error || !showing) {
    notFound();
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ShowingDetail showing={showing} />
    </div>
  );
}
