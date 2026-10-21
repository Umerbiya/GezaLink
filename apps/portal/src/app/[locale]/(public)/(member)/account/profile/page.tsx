import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { ProfileForm } from '@/components/marketplace/profile-form';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  return { title: pageTitle(t('profileTitle')), robots: PRIVATE_ROBOTS };
}

export default async function AccountProfilePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  const { data: profile } = await getTenantProfile();
  if (!profile) return null; // the (member) layout guards + redirects

  return (
    <div>
      <PageHeader title={t('profileTitle')} description={t('profileSubtitle')} />
      <div className="mt-8 max-w-2xl">
        <ProfileForm
          id={profile.id}
          fullName={profile.full_name ?? ''}
          phone={profile.phone_number ?? ''}
          email={profile.email ?? ''}
        />
      </div>
    </div>
  );
}
