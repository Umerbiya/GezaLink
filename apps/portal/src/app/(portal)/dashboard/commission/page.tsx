import { getCommissionSettings, getCommissionAuditLogs } from '@kiraylink/api';
import { CommissionSettingsForm } from '@/components/system/CommissionSettingsForm';

export const metadata = { title: 'Commission Settings | KirayLink Portal' };

export default async function CommissionSettingsPage() {
  const { data: settings, error } = await getCommissionSettings();

  if (error || !settings) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-zinc-500">Failed to load commission settings: {error as any}</p>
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

  const logsMap: Record<string, any[]> = {};
  for (const source of sources) {
    const { data } = await getCommissionAuditLogs(source);
    logsMap[source] = data || [];
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <CommissionSettingsForm settingsMap={settingsMap} logsMap={logsMap} />
    </div>
  );
}
