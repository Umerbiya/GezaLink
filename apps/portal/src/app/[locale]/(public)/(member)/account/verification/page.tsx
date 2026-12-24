import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { listMyVerificationsAction } from '@Gezalink/api/modules/identity/actions';
import { VerificationView } from '@/components/account/verification-view';
import { PageHeader } from '@/components/marketplace/page-shell';
import { getFlags } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'verification' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function VerificationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if ((await getFlags()).v2_verification !== true) notFound();
  const t = await getTranslations({ locale, namespace: 'verification' });
  const { data } = await listMyVerificationsAction();

  return (
    <div>
      <PageHeader title={t('title')} description={t('intro')} />
      <div className="mt-8 max-w-2xl">
        {data ? (
          <VerificationView accountType={data.account_type} contactVerified={data.phone_verified} badges={data.badges.trust} items={data.items} />
        ) : (
          <p role="alert" className="text-sm text-destructive">{t('loadFailed')}</p>
        )}
      </div>
    </div>
  );
}
