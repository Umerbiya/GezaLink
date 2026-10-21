import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getGuestOffer } from '@Gezalink/api/public/guest-offer-confirm';
import { GuestOfferConfirm } from '@/components/marketplace/guest-offer-confirm';

// The token is the credential: keep the page out of search indexes and out of Referer headers.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'guestOffer.confirm' });
  return { title: t('metaTitle'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function OfferConfirmPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'guestOffer.confirm' });
  const res = await getGuestOffer(token);

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      {res.error ? (
        <div className="space-y-2 rounded-xl border border-border p-6 text-center">
          <h1 className="text-lg font-semibold">{t('invalidTitle')}</h1>
          <p className="text-sm text-muted-foreground">
            {res.error.code === 'RATE_LIMITED'
              ? t('rateLimited')
              : t('invalidBody')}
          </p>
        </div>
      ) : (
        <GuestOfferConfirm token={token} offer={res.data} />
      )}
    </div>
  );
}
