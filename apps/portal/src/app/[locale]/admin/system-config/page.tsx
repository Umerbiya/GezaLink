import Link from 'next/link';
import { getSystemConfig, getMyProfile } from '@Gezalink/api';
import { SystemConfigForm } from '@/components/settings/SystemConfigForm';
import { Button } from '@/components/ui/button';
import { Tag, Landmark } from 'lucide-react';
import { redirect } from 'next/navigation';

export const metadata = {
  title: 'System Config | Gezalink Portal',
};

export default async function SystemConfigPage() {
  const { data: actor } = await getMyProfile();
  // `settings.manage` is Admin only (enforced in updateSystemConfig; the route table already admits only admin).
  if (!actor || actor.role !== 'admin') {
    redirect('/auth/login');
  }

  const { data: config, error } = await getSystemConfig();

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">System Configuration</h1>
          <p className="text-sm text-muted-foreground">
            Manage global settings: the contact channels, the Featured cap and the counter-offer limit.
          </p>
        </div>
      </div>

      {config ? (
        <SystemConfigForm initialConfig={config as any} role={actor.role} />
      ) : (
        <div className="p-4 border border-red-500/20 bg-red-500/10 text-red-400 rounded-lg">
          Could not load system configuration. Error: {error as any}
        </div>
      )}
    </div>
  );
}
