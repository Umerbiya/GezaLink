'use client';

import React, { useState, useTransition } from 'react';
import { approveIdentity, rejectIdentity } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, XCircle, FileText } from 'lucide-react';

interface IdentityVerificationQueueProps {
  profileId: string;
  docs: any[];
  actorRole: string;
}

export function IdentityVerificationQueue({ profileId, docs, actorRole }: IdentityVerificationQueueProps) {
  const [isPending, startTransition] = useTransition();

  // `verification.review`: admin and moderator. Staff cannot submit a verification (it is the user's own), so there is no upload here.
  const isAdmin = ['admin', 'moderator'].includes(actorRole);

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
                      doc.status === 'approved' ? 'text-emerald-400 border-emerald-400/20 bg-emerald-400/10' :
                        doc.status === 'rejected' ? 'text-red-400 border-red-400/20 bg-red-400/10' :
                          'text-amber-400 border-amber-400/20 bg-amber-400/10'
                    }>
                      {doc.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Submitted: {new Date(doc.created_at).toLocaleDateString()}</p>
                  {doc.status === 'rejected' && doc.note && (
                    <p className="text-xs text-red-400 mt-1">Rejected: {doc.note}</p>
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
                {isAdmin && doc.status === 'submitted' && (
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
