import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getOfferThread } from '@Gezalink/api/public/offers';
import { Link } from '@/i18n/navigation';
import { OfferThreadView } from '@/components/marketplace/offer-thread';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'offers' });
  return { title: t('metaThreadTitle') };
}

export default async function OfferThreadPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'offers' }),
    getOfferThread(id),
  ]);

  // Middleware blocks anonymous access; guard the lapsed-session edge case.
  if (res.code === 'unauthenticated') redirect(`/${locale}?signin=1&redirect=/offers`);

  if (!res.data) {
    return (
      <div className="mx-auto grid max-w-2xl place-items-center gap-4 px-4 py-24 text-center">
        <p className="font-semibold">{t('threadGone')}</p>
        <Link href="/offers" className="text-sm font-medium text-primary hover:underline">
          {t('backToOffersLink')}
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div className="border-b border-border">
        <div className="mx-auto max-w-2xl px-4 py-4 sm:px-6">
          <Link href="/offers" className="text-sm text-muted-foreground hover:text-foreground">
            ← {t('backToOffers')}
          </Link>
          <h1 className="mt-1 text-xl font-bold tracking-tight">{t('threadTitle')}</h1>
        </div>
      </div>
      <OfferThreadView initialThread={res.data} />
    </div>
  );
}
