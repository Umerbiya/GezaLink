import { redirect } from 'next/navigation';
import { getMyAccount } from '@Gezalink/api';
import { AccountSettings } from '@/components/settings/AccountSettings';
import { BackButton } from '@/components/ui/back-button';

export const metadata = {
  title: 'Account Settings | Gezalink Portal',
};

export default async function AccountSettingsPage() {
  const { data: account, error } = await getMyAccount();
  if (error || !account) redirect('/auth/login');

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div className="space-y-2">
        <BackButton href="/dashboard/settings" label="Back to Settings" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Account</h1>
          <p className="text-sm text-muted-foreground">
            Manage your profile, notifications, and password.
          </p>
        </div>
      </div>

      <AccountSettings account={account} />
    </div>
  );
}
