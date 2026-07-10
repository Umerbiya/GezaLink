import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { getCommissionSettings, getCommissionAuditLogs } from '@Gezalink/api';
import { CommissionSettingsForm } from '@/components/system/CommissionSettingsForm';

export const metadata = { title: 'Commission Settings | Gezalink Portal' };

export default async function CommissionSettingsPage() {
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

  const logsMap: Record<string, any[]> = {};
  for (const source of sources) {
    const { data } = await getCommissionAuditLogs(source);
    logsMap[source] = data || [];
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <Link
        href="/dashboard/commission/rules"
        className="flex items-center justify-between rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-sm transition-colors hover:bg-indigo-500/15"
      >
        <span className="text-foreground">
          <strong>Versioned commission rules (new)</strong> — city-scoped, time-versioned rules per the
          managed-marketplace model. The settings below remain the live source until the deal-close
          switch lands.
        </span>
        <ArrowRight className="h-4 w-4 shrink-0 text-indigo-400" />
      </Link>
      <CommissionSettingsForm settingsMap={settingsMap} logsMap={logsMap} />
    </div>
  );
}
