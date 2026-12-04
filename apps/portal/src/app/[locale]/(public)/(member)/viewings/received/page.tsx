import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { listViewingsAction } from '@Gezalink/api/modules/engagement/actions';
import { ViewingsView, type ViewingsFilter } from '@/components/viewings/viewings-view';
import { isFlagEnabled } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'viewings' });
  return { title: pageTitle(t('receivedMetaTitle')), robots: PRIVATE_ROBOTS };
}

const FILTERS = ['open', 'done', 'closed'] as const;

/** The lister's calendar list (S5.3): the viewings asked of the signed-in lister's listings, grouped by day, with confirm, propose-other-times and decline. */
export default async function ViewingsReceivedPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  if (!(await isFlagEnabled('v2_viewings'))) notFound();
  const { locale } = await params;
  const { status } = await searchParams;
  // the lister's list opens on what is still to happen
  const filter = (FILTERS as readonly string[]).includes(status ?? '') ? (status as (typeof FILTERS)[number]) : status === 'all' ? null : 'open';
  const res = await listViewingsAction({ box: 'received', status: filter ?? undefined, limit: 100 });
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/viewings/received`);
  if (res.error) throw new Error(`viewings received: ${res.error.message}`);
  return <ViewingsView box="received" filter={(filter ?? 'all') as ViewingsFilter} viewings={res.data.items} />;
}
