import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMyRequirements } from '@Gezalink/api/public/requirements';
import { MyRequestsList } from '@/components/marketplace/my-requests-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'requests' });
  return { title: t('metaTitle') };
}

export default async function AccountRequestsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'requests' }),
    getMyRequirements(),
  ]);

  // The account layout gates the shell; this covers a session that lapsed between
  // that check and this fetch.
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/account/requests`);

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>

      <MyRequestsList initialItems={res.data ?? []} initialError={!!res.error} />
    </div>
  );
}
