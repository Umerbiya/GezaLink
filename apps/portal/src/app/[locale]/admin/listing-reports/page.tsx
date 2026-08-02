import { getListingReports } from '@Gezalink/api';
import { ListingReportsTable } from '@/components/listing-reports/ListingReportsTable';

export const metadata = { title: 'Listing Reports | Gezalink Portal' };

export default async function ListingReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const resolved = await searchParams;
  const { data: reports, error } = await getListingReports({ status: resolved.status });

  if (error || !reports) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load listing reports.</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ListingReportsTable reports={reports} />
    </div>
  );
}
