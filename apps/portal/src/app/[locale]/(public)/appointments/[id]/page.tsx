import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getTenantShowings } from '@Gezalink/api/public/showings';
import { getContactChannels } from '@Gezalink/api/public/contact-attempt';
import { AppointmentDetailView } from '@/components/marketplace/appointment-detail-view';
import { Link } from '@/i18n/navigation';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'appointments' });
  return { title: t('metaDetailTitle') };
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
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 px-4 py-20 text-center">
        <p className="text-lg font-semibold">{t('notFound')}</p>
        <p className="text-sm text-muted-foreground">{t('notFoundBody')}</p>
        <Link href="/appointments" className="text-sm font-medium text-primary hover:underline">
          ← {t('back')}
        </Link>
      </div>
    );
  }

  return <AppointmentDetailView showing={showing} channels={channels} />;
}
