import { getListingDocuments } from '@Gezalink/api';
import { DocumentsTable } from '@/components/documents/DocumentsTable';

export const metadata = { title: 'Listing Documents | Gezalink Portal' };

export default async function ListingDocumentsPage({ params }: { params: { listingId: string } }) {
  const resolved = await params;
  const { data: documents, error } = await getListingDocuments(resolved.listingId);

  if (error || !documents) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load documents: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <DocumentsTable documents={documents} targetId={resolved.listingId} targetType="listing" />
    </div>
  );
}
