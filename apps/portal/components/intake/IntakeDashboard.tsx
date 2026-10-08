'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import type { IntakeDashboard as IntakeDashboardData } from '@Gezalink/api/domain/intake-queues';
import { StatTile } from '@/components/ui/stat-tile';
import { AlarmClock, CalendarClock, ClipboardList, Inbox, PhoneCall, UserX, UserCheck } from 'lucide-react';
import type { InboxView } from './intake-meta';

/**
 * The intake screen's count tiles (stage-3.md Phase 3.2).
 *
 *
 * Two tiles are not inbox filters and say so by what they do: "My active
 * intake" is a personal count with nothing to filter to, and "Follow-ups due"
 * leaves for the follow-up worklist.
 */
export function IntakeDashboard({ dashboard, activeView }: { dashboard: IntakeDashboardData; activeView: InboxView }) {
  const router = useRouter();
  const open = (view: InboxView) => router.push(view === 'all' ? '/admin/intake' : `/admin/intake?view=${view}`);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Open inquiries" value={dashboard.openInquiries} icon={PhoneCall} tone="neutral" active={activeView === 'inquiries'} onClick={() => open('inquiries')} />
        <StatTile label="New requirements" value={dashboard.newRequirements} icon={Inbox} tone="neutral" active={activeView === 'new'} onClick={() => open('new')} />
        <StatTile label="Qualifying" value={dashboard.qualifying} icon={ClipboardList} tone="amber" active={activeView === 'qualifying'} onClick={() => open('qualifying')} />
        <StatTile label="Overdue" value={dashboard.overdue} icon={AlarmClock} tone={dashboard.overdue > 0 ? 'red' : 'emerald'} active={activeView === 'overdue'} onClick={() => open('overdue')} />
        <StatTile label="No advisor available" value={dashboard.noAdvisorAvailable} icon={UserX} tone={dashboard.noAdvisorAvailable > 0 ? 'red' : 'emerald'} active={activeView === 'no_advisor'} onClick={() => open('no_advisor')} />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="My active intake" value={dashboard.myActiveIntake} icon={UserCheck} tone="neutral" active={false} onClick={() => open('all')} />
        <StatTile label="Follow-ups due" value={dashboard.followUpsDue} icon={CalendarClock} tone={dashboard.followUpsDue > 0 ? 'amber' : 'neutral'} active={false} onClick={() => router.push('/admin/follow-ups')} />
      </div>
      <p className="text-xs text-muted-foreground">
        Overdue means older than {formatSla(dashboard.slaMinutes)} (set by a super admin under Intake Settings), or a guest contact whose window has closed.
      </p>
    </div>
  );
}

function formatSla(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? '' : 's'}`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return `${minutes} minutes`;
}
