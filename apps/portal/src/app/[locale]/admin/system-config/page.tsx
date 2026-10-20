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
  // City Admins may manage the call center number; other global settings are
  // super_admin-only (enforced in updateSystemConfig + hidden in the form).
  if (!actor || (actor.role !== 'super_admin' && actor.role !== 'city_admin')) {
    redirect('/auth/login');
  }

  const { data: config, error } = await getSystemConfig();

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">System Configuration</h1>
          <p className="text-sm text-muted-foreground">
            Manage global settings: the anti-leakage threshold, offer and reservation timing, and the deal variance tolerance.
          </p>
        </div>
        {actor.role === 'super_admin' && (
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/system-config/boost-packages">
              <Button variant="outline" className="border-border">
                <Tag className="h-3.5 w-3.5" /> Boost Pricing
              </Button>
            </Link>
            <Link href="/admin/system-config/payment-accounts">
              <Button variant="outline" className="border-border">
                <Landmark className="h-3.5 w-3.5" /> Payment Accounts
              </Button>
            </Link>
          </div>
        )}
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
