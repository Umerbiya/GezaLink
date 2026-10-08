'use client';

import React, { useState, useTransition } from 'react';
import { uploadIdentityDocument, approveIdentity, rejectIdentity } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, XCircle, FileText, Loader2 } from 'lucide-react';

interface IdentityVerificationQueueProps {
  profileId: string;
  docs: any[];
  actorRole: string;
}

export function IdentityVerificationQueue({ profileId, docs, actorRole }: IdentityVerificationQueueProps) {
  const [isPending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);

  const isAdmin = ['super_admin', 'city_admin', 'subcity_admin'].includes(actorRole);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const fd = new FormData();
    fd.append('file', file);

    const res = await uploadIdentityDocument(profileId, fd);
    setUploading(false);

    if ((res.error as any)?.code === 'DUPLICATE_DOCUMENT' || (res.error as any) === 'DUPLICATE_DOCUMENT') {
      if (confirm(`Warning: Document already used for profile: "${(res as any).duplicateName}". Override?`)) {
        setUploading(true);
        await uploadIdentityDocument(profileId, fd, true);
        setUploading(false);
      }
    } else if (res.error) {
      alert('Upload failed: ' + res.error);
    }
  };

  const handleApprove = (id: string) => {
    startTransition(async () => {
      await approveIdentity(id);
    });
  };

  const handleReject = (id: string) => {
    const reason = prompt('Reason for rejection:');
    if (!reason) return;
    startTransition(async () => {
      await rejectIdentity(id, reason);
    });
  };

  return (
    <div className="space-y-6">
      <div className="p-4 border border-border rounded-lg bg-card/50">
        <label className="text-sm font-medium text-muted-foreground block mb-2">Upload New Identity Document</label>
        <div className="flex items-center gap-4">
          <Input type="file" accept=".pdf,image/*" onChange={handleUpload} disabled={uploading} className="bg-background border-border text-foreground max-w-sm" />
          {uploading && <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />}
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-lg font-medium text-foreground">Submitted Documents</h3>
        {docs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents submitted yet.</p>
        ) : (
          docs.map(doc => (
            <div key={doc.id} className="flex items-center justify-between p-4 border border-border rounded-lg bg-background">
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 bg-card rounded flex items-center justify-center">
                  <FileText className="h-5 w-5 text-muted-foreground" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-foreground">Document</p>
                    <Badge variant="outline" className={
                      doc.status === 'verified' ? 'text-emerald-400 border-emerald-400/20 bg-emerald-400/10' :
                        doc.status === 'rejected' ? 'text-red-400 border-red-400/20 bg-red-400/10' :
                          'text-amber-400 border-amber-400/20 bg-amber-400/10'
                    }>
                      {doc.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Submitted: {new Date(doc.created_at).toLocaleDateString()}</p>
                  {doc.rejection_reason && (
                    <p className="text-xs text-red-400 mt-1">Rejected: {doc.rejection_reason}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {doc.document_href ? (
                  <a href={doc.document_href} target="_blank" rel="noreferrer">
                    <Button variant="outline" size="sm" className="border-border text-muted-foreground">View</Button>
                  </a>
                ) : (
                  <Button variant="outline" size="sm" className="border-border text-muted-foreground" disabled>View</Button>
                )}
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
