'use client';

import React, { useState, useTransition } from 'react';
import { uploadOwnershipDocument, approveOwnership, rejectOwnership } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, XCircle, FileText, Loader2 } from 'lucide-react';

interface OwnershipVerificationQueueProps {
  listingId: string;
  docs: any[];
  actorRole: string;
}

export function OwnershipVerificationQueue({ listingId, docs, actorRole }: OwnershipVerificationQueueProps) {
  const [isPending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);

  const isAdmin = ['super_admin', 'city_admin', 'subcity_admin'].includes(actorRole);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const fd = new FormData();
    fd.append('file', file);

    const res = await uploadOwnershipDocument(listingId, fd);
    setUploading(false);

    if ((res.error as any)?.code === 'DUPLICATE_DOCUMENT' || (res.error as any) === 'DUPLICATE_DOCUMENT') {
      if (confirm(`Warning: Document already used for listing: "${(res as any).duplicateListingTitle}". Override?`)) {
        setUploading(true);
        await uploadOwnershipDocument(listingId, fd, true);
        setUploading(false);
      }
    } else if (res.error) {
      alert('Upload failed: ' + res.error);
    }
  };

  const handleApprove = (id: string) => {
    startTransition(async () => {
      await approveOwnership(listingId, id);
    });
  };

  const handleReject = (id: string) => {
    const reason = prompt('Reason for rejection:');
    if (!reason) return;
    startTransition(async () => {
      await rejectOwnership(listingId, id, reason);
    });
  };

  return (
    <div className="space-y-6">
      <div className="p-4 border border-zinc-800 rounded-lg bg-zinc-900/50">
        <label className="text-sm font-medium text-zinc-300 block mb-2">Upload New Ownership Document (Karta/Deed)</label>
        <div className="flex items-center gap-4">
          <Input type="file" accept=".pdf,image/*" onChange={handleUpload} disabled={uploading} className="bg-zinc-950 border-zinc-800 text-zinc-100 max-w-sm" />
          {uploading && <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />}
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-lg font-medium text-zinc-100">Submitted Documents</h3>
        {docs.length === 0 ? (
          <p className="text-sm text-zinc-500">No documents submitted yet.</p>
        ) : (
          docs.map(doc => (
            <div key={doc.id} className="flex items-center justify-between p-4 border border-zinc-800 rounded-lg bg-zinc-950">
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 bg-zinc-900 rounded flex items-center justify-center">
                  <FileText className="h-5 w-5 text-zinc-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-zinc-200">Ownership Proof</p>
                    <Badge variant="outline" className={
                      doc.status === 'verified' ? 'text-emerald-400 border-emerald-400/20 bg-emerald-400/10' :
                        doc.status === 'rejected' ? 'text-red-400 border-red-400/20 bg-red-400/10' :
                          'text-amber-400 border-amber-400/20 bg-amber-400/10'
                    }>
                      {doc.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-zinc-500 mt-1">Submitted: {new Date(doc.created_at).toLocaleDateString()}</p>
                  {doc.rejection_reason && (
                    <p className="text-xs text-red-400 mt-1">Rejected: {doc.rejection_reason}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <a href={`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${doc.document_url}`} target="_blank" rel="noreferrer">
                  <Button variant="outline" size="sm" className="border-zinc-800 text-zinc-300">View</Button>
                </a>
                {isAdmin && doc.status === 'pending' && (
                  <>
                    <Button variant="ghost" size="sm" className="text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10" onClick={() => handleApprove(doc.id)} disabled={isPending}>
                      <CheckCircle className="h-4 w-4 mr-1" /> Approve
                    </Button>
                    <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-300 hover:bg-red-400/10" onClick={() => handleReject(doc.id)} disabled={isPending}>
                      <XCircle className="h-4 w-4 mr-1" /> Reject
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
