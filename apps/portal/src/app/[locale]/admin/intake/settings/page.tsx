import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile, getSystemConfig, type IntakeWorkingHours } from '@Gezalink/api';
import { IntakeSettingsForm } from '@/components/intake/IntakeSettingsForm';
import { Bell } from 'lucide-react';

export const metadata = { title: 'Intake Settings | Gezalink Portal' };

/**
 * Team-level intake settings: shift hours and the SLA window. Super-admin only —
 * `route-rules.ts` carries the narrower `/admin/intake/settings` rule ahead of
 * the intake-accessible `/admin/intake` tree, and this check is the page's own
 * door. Notification preferences are per-agent and deliberately not duplicated
 * here; they live under Settings → Account.
 */
export default async function IntakeSettingsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') redirect('/admin/intake');

  const { data: config, error } = await getSystemConfig();
  if (error || !config) {
    return <div className="p-6 text-destructive">Failed to load settings: {error?.message}</div>;
  }

  const workingHours = (config.call_center_working_hours ?? null) as IntakeWorkingHours | null;

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Intake Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Shift hours and the service-level window for the intake desk.</p>
      </div>

      <IntakeSettingsForm initial={workingHours} initialSlaMinutes={config.intake_sla_minutes} />

      <div className="flex items-start gap-3 rounded-xl border border-border bg-card/50 p-4">
        <Bell className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="text-sm">
          <p className="font-medium text-foreground">Notification preferences</p>
          <p className="mt-0.5 text-muted-foreground">
            Those are per-agent, not team-wide — each agent manages their own under{' '}
            <Link href="/admin/settings/account" className="text-indigo-500 hover:underline">Settings → Account</Link>.
          </p>
        </div>
      </div>
    </div>
  );
}
