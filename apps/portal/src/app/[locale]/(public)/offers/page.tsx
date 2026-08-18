import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getMyOffers } from '@Gezalink/api/public/offers';
import { MyOffersList } from '@/components/marketplace/my-offers-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My offers · GezaLink' };

export default async function MyOffersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const res = await getMyOffers();

  // Middleware already blocks anonymous access; this guards the edge case where
  // the session lapsed between the cookie check and this fetch.
  if (res.code === 'unauthenticated') redirect(`/${locale}?signin=1&redirect=/offers`);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight">My offers</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Track and negotiate the offers you’ve sent to owners.
      </p>

      <MyOffersList
        initialItems={res.data?.items ?? []}
        initialCursor={res.data?.nextCursor ?? null}
        initialError={!!res.error}
      />
    </div>
  );
}
