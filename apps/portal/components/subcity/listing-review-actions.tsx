'use client';

import { approveListing, rejectListing } from '@Gezalink/api';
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

export function ListingReviewActions({ listingId }: { listingId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const res = await approveListing(listingId);
      if (res.error) return setError(res.error.message);
      router.replace('/dashboard/subcity/listings/review?status=approved');
    });
  };

  const reject = () => {
    if (reason.trim().length < 4) return setError('Please enter a rejection reason.');
    setError(null);
    startTransition(async () => {
      const res = await rejectListing(listingId, reason.trim());
      if (res.error) return setError(res.error.message);
      setRejectOpen(false);
      router.replace('/dashboard/subcity/listings/review?status=rejected');
    });
  };

  return (
    <>
      <StickyBar>
        <Button variant="destructive" className="h-11 flex-1" onClick={() => setRejectOpen(true)} disabled={pending}>
          <X className="h-4 w-4" /> Reject
        </Button>
        <Button className="h-11 flex-1" onClick={approve} disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Check className="h-4 w-4" /> Approve</>}
        </Button>
      </StickyBar>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject listing</DialogTitle>
            <DialogDescription>The broker is notified with your reason and can correct and resubmit.</DialogDescription>
          </DialogHeader>
          <Textarea placeholder="Reason for rejection (required)…" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} />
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
