import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS } from '@/lib/seo';
import { getTranslations } from 'next-intl/server';
import { getTenantShowings } from '@Gezalink/api/public/showings';
import { AppointmentsList } from '@/components/marketplace/appointments-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'appointments' });
  return { title: t('metaTitle'), robots: PRIVATE_ROBOTS };
}

export default async function AppointmentsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'appointments' }),
    getTenantShowings(),
  ]);

  // Middleware already blocks anonymous access; this guards the edge case where the
  // session lapsed (or a non-tenant hit the page) between the cookie check and here.
  if (res.error === 'UNAUTHENTICATED' || res.error === 'UNAUTHORIZED')
    redirect(`/${locale}?signin=1&redirect=/appointments`);

  return (
    <div className="max-w-3xl">
      <PageHeader title={t('title')} description={t('subtitle')} />

      <AppointmentsList initialItems={res.data ?? []} initialError={!!res.error} />
    </div>
  );
}
