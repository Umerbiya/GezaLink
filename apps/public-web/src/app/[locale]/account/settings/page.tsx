import { redirect } from 'next/navigation';
import { getTenantProfile } from '@kiraylink/api/public/tenant-account';
import { SettingsClient } from './SettingsClient';

export const metadata = {
  title: 'Profile Settings | KirayLink',
};

export default async function SettingsPage({ params }: { params: { locale: string } }) {
  const { data: profile, error } = await getTenantProfile();

  if (error || !profile) {
    redirect(`/${params.locale}/auth/login`);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Profile Settings</h1>
      
      <SettingsClient profile={profile} />
    </div>
  );
}
