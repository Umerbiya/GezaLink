import { getTranslations } from 'next-intl/server';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { ProfileForm } from '@/components/marketplace/profile-form';

export default async function AccountProfilePage() {
  const t = await getTranslations('account');
  const { data: profile } = await getTenantProfile();
  if (!profile) return null; // layout guards + redirects

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{t('profileTitle')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('profileSubtitle')}</p>
      <div className="mt-6">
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
