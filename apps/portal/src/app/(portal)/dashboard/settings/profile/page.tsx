import { getMyProfile, getSubCityAdminProfile } from '@kiraylink/api';
import { ProfileSettings } from '@/components/settings/ProfileSettings';
import { redirect } from 'next/navigation';

export const metadata = {
  title: 'Profile Settings | KirayLink Portal',
};

export default async function ProfileSettingsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  // Only subcity_admin has a SubCityAdminProfile to configure
  if (actor.role !== 'subcity_admin') {
    return (
      <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-4xl">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Profile Settings</h1>
          <p className="text-sm text-zinc-400">Manage your operational identity and preferences.</p>
        </div>
        <div className="p-8 border border-zinc-800 bg-zinc-900 rounded-xl text-center">
          <p className="text-zinc-400">
            You are logged in as <strong className="text-zinc-200 capitalize">{actor.role.replace(/_/g, ' ')}</strong>.
            <br />
            Operational identity settings are available for SubCity Admins only.
          </p>
        </div>
      </div>
    );
  }

  const { data: subProfile, error } = await getSubCityAdminProfile(actor.id);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Profile Settings</h1>
        <p className="text-sm text-zinc-400">
          Manage your routing phone number and payout bank details for{' '}
          {subProfile?.assigned_sub_city?.name ?? 'your sub-city'}.
        </p>
      </div>

      {subProfile ? (
        <ProfileSettings subProfile={subProfile as any} actorId={actor.id} />
      ) : (
        <div className="p-4 border border-red-500/20 bg-red-500/10 text-red-400 rounded-lg">
          Could not load your SubCity Admin profile. Error: {error as any}
        </div>
      )}
    </div>
  );
}
