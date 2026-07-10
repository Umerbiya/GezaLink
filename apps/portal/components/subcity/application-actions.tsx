'use client';

import { approveBrokerApplication, rejectBrokerApplication } from '@Gezalink/api';
import { Check, Loader2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { StickyBar } from '@/components/subcity/field-ui';

export function ApplicationActions({ applicationId, applicantName }: { applicationId: string; applicantName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const res = await approveBrokerApplication(applicationId);
      if (res.error) return setError(res.error.message);
      setApproveOpen(false);
      router.replace('/dashboard/subcity/applications?status=approved');
    });
  };

  const reject = () => {
    if (reason.trim().length < 4) return setError('Please enter a rejection reason.');
    setError(null);
    startTransition(async () => {
      const res = await rejectBrokerApplication(applicationId, reason.trim());
      if (res.error) return setError(res.error.message);
      setRejectOpen(false);
      router.replace('/dashboard/subcity/applications?status=rejected');
    });
  };

  return (
    <>
      <StickyBar>
        <Button variant="destructive" className="h-11 flex-1" onClick={() => setRejectOpen(true)}>
          <X className="h-4 w-4" /> Reject
        </Button>
        <Button className="h-11 flex-1" onClick={() => setApproveOpen(true)}>
          <Check className="h-4 w-4" /> Approve
        </Button>
      </StickyBar>

      {/* Approve */}
      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve application</DialogTitle>
            <DialogDescription>
              {applicantName} will be created as a <strong>Standard Broker</strong> and sent their login
              credentials by SMS. Tier promotions are handled later by City Admin.
            </DialogDescription>
          </DialogHeader>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproveOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={approve} disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm Approval'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject application</DialogTitle>
            <DialogDescription>The applicant will be notified by SMS with your reason.</DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Reason for rejection (required)…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
          />
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={reject} disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm Rejection'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
