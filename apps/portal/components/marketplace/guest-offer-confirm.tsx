'use client';

import { useState, useTransition } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { confirmGuestOffer } from '@Gezalink/api/public/guest-offer-confirm';
import type { GuestOfferSummary } from '@Gezalink/api/domain/guest-offers';

/** The guest's equivalent of confirming a draft in the app (P3.3). One tap, one time. */
export function GuestOfferConfirm({ token, offer }: { token: string; offer: GuestOfferSummary }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) {
    return (
      <div className="space-y-2 rounded-xl border border-border p-6 text-center">
        <Check className="mx-auto size-8 text-primary" />
        <h1 className="text-lg font-semibold">Offer sent</h1>
        <p className="text-sm text-muted-foreground">Your Gezalink agent will follow up with the owner and call you with their answer.</p>
      </div>
    );
  }

  const amount = Number(offer.amount).toLocaleString('en-US');
  const confirm = () => {
    setError(null);
    start(async () => {
      const res = await confirmGuestOffer(token);
      if (res.error) {
        setError(res.error.code === 'NOT_FOUND'
          ? 'This link has expired or was already used. Ask your agent for a new one.'
          : res.error.message === 'listing_not_available'
            ? 'This property is no longer available.'
            : 'We could not send your offer. Please try again.');
        return;
      }
      setDone(true);
    });
  };

  return (
    <div className="space-y-4 rounded-xl border border-border p-6">
      <h1 className="text-lg font-semibold">Confirm your offer</h1>
      <p className="text-sm text-muted-foreground">Your Gezalink agent prepared this offer after speaking with you. Nothing is sent to the owner until you confirm.</p>
      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Property</dt><dd className="text-right font-medium">{offer.listingTitle}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Offer</dt><dd className="font-medium">ETB {amount}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Occupants</dt><dd className="font-medium">{offer.occupantCount}</dd></div>
        {offer.moveInDate && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Move-in</dt><dd className="font-medium">{new Date(offer.moveInDate).toLocaleDateString()}</dd></div>}
        {offer.leaseDurationMonths && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Lease</dt><dd className="font-medium">{offer.leaseDurationMonths} months</dd></div>}
      </dl>
      {!offer.listingAvailable && <p className="text-sm text-destructive">This property is no longer available.</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <button
        type="button"
        onClick={confirm}
        disabled={pending || !offer.listingAvailable}
        className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {pending && <Loader2 className="size-4 animate-spin" />} Confirm and send my offer
      </button>
    </div>
  );
}
