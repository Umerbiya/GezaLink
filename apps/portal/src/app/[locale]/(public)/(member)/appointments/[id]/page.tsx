import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getTenantShowings } from '@Gezalink/api/public/showings';
import { getContactChannels } from '@Gezalink/api/public/contact-channels';
import { AppointmentDetailView } from '@/components/marketplace/appointment-detail-view';
import { Link } from '@/i18n/navigation';
import { CalendarX } from 'lucide-react';
import { EmptyState } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { PRIVATE_ROBOTS } from '@/lib/seo';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'appointments' });
  return { title: t('metaDetailTitle'), robots: PRIVATE_ROBOTS };
}

export default async function AppointmentDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;

  // The tenant's showings are few, so one fetch backs both the list and detail
  // (mirrors the mobile appointments provider's shared dataset + getById).
  const [res, channels, t] = await Promise.all([
    getTenantShowings(),
    getContactChannels(),
    getTranslations({ locale, namespace: 'appointments' }),
  ]);

  if (res.error === 'UNAUTHENTICATED' || res.error === 'UNAUTHORIZED')
    redirect(`/${locale}?signin=1&redirect=/appointments`);

  const showing = res.data?.find((s) => s.id === id);

  if (!showing) {
    return (
      <EmptyState
        as="h1"
        icon={CalendarX}
        tone="muted"
        title={t('notFound')}
        body={t('notFoundBody')}
        action={
          <Link href="/appointments" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
            {t('back')}
          </Link>
        }
      />
    );
  }

  return (
    <div className="max-w-3xl">
      <AppointmentDetailView showing={showing} channels={channels} />
    </div>
  );
}
