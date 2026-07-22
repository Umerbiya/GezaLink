import { redirect } from 'next/navigation';
import { getCommissionSettings, getCommissionAuditLogs, getMyProfile } from '@Gezalink/api';
import { CommissionSettingsForm } from '@/components/system/CommissionSettingsForm';
import { CommissionTabs } from '@/components/commission/CommissionTabs';

export const metadata = { title: 'Commission Settings | Gezalink Portal' };

export default async function CommissionSettingsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (actor.role !== 'super_admin') redirect('/dashboard');

  const { data: settings, error } = await getCommissionSettings();

  if (error || !settings) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load commission settings: {error as any}</p>
      </div>
    );
  }

  const settingsMap: Record<string, any> = {};
  for (const s of settings) {
    settingsMap[s.listing_source] = s;
  }

  const sources = [
    'owner_self_listed',
    'subcity_admin_sourced',
    'standard_broker_sourced',
    'premium_broker_sourced'
  ];

  const logsResults = await Promise.all(sources.map((source) => getCommissionAuditLogs(source)));
  const logsMap: Record<string, any[]> = {};
  sources.forEach((source, i) => {
    logsMap[source] = logsResults[i].data || [];
  });

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <CommissionTabs role={actor.role} />
      <div className="space-y-6">
      <CommissionSettingsForm settingsMap={settingsMap} logsMap={logsMap} />
      </div>
    </div>
  );
}
