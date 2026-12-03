'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { renewListingAction } from '@Gezalink/api/modules/listings/actions';
import { useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PostingFeePanel, type PlanChoice } from '@/components/listing-wizard/posting-fee';
import { errorCopyKey } from '@/lib/posting-fee';

/**
 * Renewing an expired listing (S4.4): a renewal takes a NEW slot, so the lister is told what it uses or costs before it happens.
 * Stock or the free window renews on the spot; with billing on and nothing in stock they pick a duration and carry on to the
 * payment screen, where the listing waits (`pending_payment`) until Finance confirms.
 */
export function RenewDialog({ listing, onClose }: { listing: { id: string; title: string } | null; onClose: () => void }) {
  const t = useTranslations('posting');
  const common = useTranslations('dashboard');
  const router = useRouter();
  const [choice, setChoice] = useState<PlanChoice | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const paying = choice?.plan.mode === 'payment';

  const renew = () => {
    if (!listing) return;
    start(async () => {
      setProblem(null);
      const res = await renewListingAction(listing.id, paying ? choice?.duration : null);
      if (res.error) {
        const key = errorCopyKey('posting', res.error);
        return setProblem(t.has(key as never) ? t(key as never) : common('errors.generic'));
      }
      if (res.data.order) return router.push(`/dashboard/orders/${res.data.order.id}`);
      toast.success(common('toastDone'));
      onClose();
      router.refresh();
    });
  };

  return (
    <Dialog open={listing !== null} onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent closeLabel={common('bulk.cancel')}>
        <DialogHeader>
          <DialogTitle>{t('renewTitle')}</DialogTitle>
          <DialogDescription>{listing?.title}</DialogDescription>
        </DialogHeader>
        {listing && <PostingFeePanel key={listing.id} listingId={listing.id} onChange={setChoice} className="border-0 p-0 shadow-none" />}
        {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="outline" size="md" disabled={pending} onClick={onClose}>{common('bulk.cancel')}</Button>
          <Button size="md" disabled={pending || !choice || (paying && choice?.duration == null) || (choice?.plan.mode === 'awaiting_payment')} onClick={renew}>
            {pending ? t('renewing') : paying ? t('continue') : t('renewConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
