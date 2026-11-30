'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { confirmGuestOffer } from '@Gezalink/api/public/guest-offer-confirm';
import type { GuestOfferSummary } from '@Gezalink/api/domain/guest-offers';

/** The guest's equivalent of confirming a draft in the app (P3.3). One tap, one time. */
export function GuestOfferConfirm({ token, offer }: { token: string; offer: GuestOfferSummary }) {
  const t = useTranslations('guestOffer.confirm');
  const locale = useLocale();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) {
    return (
      <div className="space-y-2 rounded-xl border border-border p-6 text-center">
        <Check className="mx-auto size-8 text-primary" />
        <h1 className="text-lg font-semibold">{t('doneTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('doneBody')}</p>
      </div>
    );
  }

  const amount = Number(offer.amount).toLocaleString(locale);
  const when = new Date(offer.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const confirm = () => {
    setError(null);
    start(async () => {
      const res = await confirmGuestOffer(token);
      if (res.error) {
        setError(res.error.code === 'NOT_FOUND'
          ? t('errExpired')
          : res.error.message === 'listing_not_available'
            ? t('unavailable')
            : t('errGeneric'));
        return;
      }
      setDone(true);
    });
  };

  return (
    <div className="space-y-4 rounded-xl border border-border p-6">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t('property')}</dt><dd className="text-right font-medium">{offer.listingTitle}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t('offer')}</dt><dd className="font-medium">{t('amount', { amount })}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t('occupants')}</dt><dd className="font-medium">{offer.occupantCount}</dd></div>
        {offer.moveInDate && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t('moveIn')}</dt><dd className="font-medium">{new Date(offer.moveInDate).toLocaleDateString(locale)}</dd></div>}
        {offer.leaseDurationMonths && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t('lease')}</dt><dd className="font-medium">{t('leaseMonths', { count: offer.leaseDurationMonths })}</dd></div>}
      </dl>
      {!offer.listingAvailable && (
        <Alert variant="destructive">
          <AlertDescription>{t('unavailable')}</AlertDescription>
        </Alert>
      )}
      <p className="text-xs text-muted-foreground">{t('expires', { when })}</p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button size="touch" className="w-full" onClick={confirm} disabled={pending || !offer.listingAvailable}>
        {pending && <Loader2 className="animate-spin" aria-hidden />} {t('confirmButton')}
      </Button>
    </div>
  );
}
