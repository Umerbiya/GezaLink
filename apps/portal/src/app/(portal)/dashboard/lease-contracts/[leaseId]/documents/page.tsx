import { getLeaseDocuments } from '@kiraylink/api';
import { DocumentsTable } from '@/components/documents/DocumentsTable';

export const metadata = { title: 'Lease Documents | KirayLink Portal' };

export default async function LeaseDocumentsPage({ params }: { params: { leaseId: string } }) {
  const resolved = await params;
  const { data: documents, error } = await getLeaseDocuments(resolved.leaseId);

  if (error || !documents) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-zinc-500">Failed to load documents: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <DocumentsTable documents={documents} targetId={resolved.leaseId} targetType="lease" />
    </div>
  );
}
