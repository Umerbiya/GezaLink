import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getListingAnalyticsAction, listMyListingStatsAction } from '@Gezalink/api/modules/engagement/actions';
import { AnalyticsView } from '@/components/analytics/analytics-view';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';
import { plansOpen } from '@/lib/account-links';
import { getFlags } from '@/lib/flags';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'analytics' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/**
 * The lister's analytics (S5.4): every listing's counters, and for the listing chosen in `?listing=` its windows and, on a plan with
 * analytics, the 30 or 90 day trend, the sources and the comparison with similar listings.
 */
export default async function AnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ listing?: string; days?: string }>;
}) {
  const { locale } = await params;
  const { listing, days: rawDays } = await searchParams;
  const days = rawDays === '90' ? 90 : 30;

  const stats = await listMyListingStatsAction();
  if (stats.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/analytics`);
  if (stats.error) throw new Error(`analytics: ${stats.error.message}`);

  const selectedId = stats.data.items.find((i) => i.listing_id === listing)?.listing_id ?? null;
  const detail = selectedId ? await getListingAnalyticsAction({ listing_id: selectedId, days }) : null;
  return <AnalyticsView stats={stats.data} detail={detail?.data ?? null} selectedId={selectedId} days={days} plansOpen={plansOpen(await getFlags())} />;
}
