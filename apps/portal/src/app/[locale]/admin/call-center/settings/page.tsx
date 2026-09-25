import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile, getSystemConfig, getCallCenterWorkstation, type CallCenterWorkingHours } from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { CallCenterSettingsForm } from '@/components/call-center/CallCenterSettingsForm';
import { Bell } from 'lucide-react';

export const metadata = { title: 'Call Center Settings | Gezalink Portal' };

/**
 * Phase 7 (call center) — docs/callcenter/sep_25_implementationplan.md §5
 * Phase 7 item 4 / §8.2 0.6. super_admin only: working hours are a team-level
 * config, not a per-agent one. Notification preferences are deliberately NOT
 * duplicated here — an agent's own prefs live on the existing
 * /admin/settings/account (Profile.notification_prefs), linked below.
 */
const ROLES = ['super_admin'];

export default async function CallCenterSettingsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin/call-center');

  const [{ data: config }, hubRes] = await Promise.all([
    getSystemConfig(),
    getCallCenterWorkstation(),
  ]);

  const workingHours = (config?.call_center_working_hours ?? null) as CallCenterWorkingHours | null;

  return (
    <div className="max-w-3xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />

      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Call Center Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">Team-level shift hours for the intake desk.</p>
      </div>

      <CallCenterSettingsForm initial={workingHours} />

      <div className="p-4 rounded-xl border border-border bg-card/50 flex items-start gap-3">
        <Bell className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="text-sm">
          <p className="text-foreground font-medium">Notification preferences</p>
          <p className="text-muted-foreground mt-0.5">
            Those are per-agent, not team-wide — each agent manages their own under{' '}
            <Link href="/admin/settings/account" className="text-indigo-500 hover:underline">Settings → Account</Link>.
          </p>
        </div>
      </div>
    </div>
  );
}
