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
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

const FILTERS = ['open', 'done', 'closed'] as const;

/** "My viewings" (S5.3): the viewings the signed-in member asked for, soonest first, each with the buttons that apply to them. Replaces `/appointments`. */
export default async function MyViewingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  if (!(await isFlagEnabled('v2_viewings'))) notFound();
  const { locale } = await params;
  const { status } = await searchParams;
  const filter = (FILTERS as readonly string[]).includes(status ?? '') ? (status as (typeof FILTERS)[number]) : null;
  const res = await listViewingsAction({ box: 'made', status: filter ?? undefined, limit: 100 });
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/viewings`);
  if (res.error) throw new Error(`my viewings: ${res.error.message}`);
  return <ViewingsView box="made" filter={(filter ?? 'all') as ViewingsFilter} viewings={res.data.items} />;
}
