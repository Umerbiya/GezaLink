import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { getGuestOffer } from '@Gezalink/api/public/guest-offer-confirm';
import { GuestOfferConfirm } from '@/components/marketplace/guest-offer-confirm';

// The token is the credential: keep the page out of search indexes and out of Referer headers.
export const metadata: Metadata = {
  title: 'Confirm your offer · Gezalink',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OfferConfirmPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const res = await getGuestOffer(token);

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      {res.error ? (
        <div className="space-y-2 rounded-xl border border-border p-6 text-center">
          <h1 className="text-lg font-semibold">This link can’t be used</h1>
          <p className="text-sm text-muted-foreground">
            {res.error.code === 'RATE_LIMITED'
              ? 'Too many attempts. Please try again in a little while.'
              : 'It may have expired, or the offer was already confirmed. Ask your Gezalink agent to send a new link.'}
          </p>
        </div>
      ) : (
        <GuestOfferConfirm token={token} offer={res.data} />
      )}
    </div>
  );
}
