import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS } from '@/lib/seo';
import { getTranslations } from 'next-intl/server';
import { getMyOffers } from '@Gezalink/api/public/offers';
import { MyOffersList } from '@/components/marketplace/my-offers-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'offers' });
  return { title: t('metaTitle'), robots: PRIVATE_ROBOTS };
}

export default async function MyOffersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'offers' }),
    getMyOffers(),
  ]);

  // Middleware already blocks anonymous access; this guards the edge case where
  // the session lapsed between the cookie check and this fetch.
  if (res.code === 'unauthenticated') redirect(`/${locale}?signin=1&redirect=/offers`);

  return (
    <div className="max-w-3xl">
      <PageHeader title={t('title')} description={t('subtitle')} />

      <MyOffersList
        initialItems={res.data?.items ?? []}
        initialCursor={res.data?.nextCursor ?? null}
        initialError={!!res.error}
      />
    </div>
  );
}
