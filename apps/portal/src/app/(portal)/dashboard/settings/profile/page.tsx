import { getMyProfile, getSubCityAdminProfile, errorMessage } from '@Gezalink/api';
import { ProfileSettings } from '@/components/settings/ProfileSettings';
import { BackButton } from '@/components/ui/back-button';
import { redirect } from 'next/navigation';

export const metadata = {
  title: 'Profile Settings | Gezalink Portal',
};

export default async function ProfileSettingsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  // Only subcity_admin has a SubCityAdminProfile to configure — all other roles
  // are sent back to the Settings hub (which shows the sections they *do* own).
  if (actor.role !== 'subcity_admin') redirect('/dashboard/settings');

  const { data: subProfile, error } = await getSubCityAdminProfile(actor.id);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div className="space-y-2">
        <BackButton href="/dashboard/settings" label="Back to Settings" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Lead Routing & Payout</h1>
          <p className="text-sm text-muted-foreground">
            Manage your routing phone number and payout bank details for{' '}
            {subProfile?.assigned_sub_city?.name ?? 'your sub-city'}.
          </p>
        </div>
      </div>

      {subProfile ? (
        <ProfileSettings subProfile={subProfile as any} actorId={actor.id} />
      ) : (
        <div className="p-4 border border-red-500/20 bg-red-500/10 text-red-400 rounded-lg">
          Could not load your SubCity Admin profile. {error ? errorMessage(error) : ''}
        </div>
      )}
    </div>
  );
}
