import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { listOffersAction } from '@Gezalink/api/modules/engagement/actions';
import { OffersView, type OffersFilter } from '@/components/offers/offers-view';
import { isFlagEnabled } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'offers' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

const FILTERS = ['open', 'accepted', 'closed'] as const;

/** "My offers" (S5.2): the offers the signed-in member made, each with the buttons that apply to them. */
export default async function MyOffersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  if (!(await isFlagEnabled('v2_offers'))) notFound();
  const { locale } = await params;
  const { status } = await searchParams;
  const filter = (FILTERS as readonly string[]).includes(status ?? '') ? (status as (typeof FILTERS)[number]) : null;
  const res = await listOffersAction({ box: 'made', status: filter ?? undefined, limit: 100 });
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/offers`);
  if (res.error) throw new Error(`my offers: ${res.error.message}`);
  return <OffersView box="made" filter={(filter ?? 'all') as OffersFilter} offers={res.data.items} />;
}
