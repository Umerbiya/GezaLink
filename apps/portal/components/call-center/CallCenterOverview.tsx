import Link from 'next/link';
import type {
  CallCenterWorkstation,
  SlaMatrixRow,
  MyActiveIntakeRow,
  RecentActivityRow,
} from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  PhoneCall, Search, Tag, Ghost, ShieldQuestion, CalendarClock,
  CheckCircle2, AlarmClock, PhoneOff, ClipboardList, History, ArrowRight,
} from 'lucide-react';

/**
 * The call-center dashboard body (Phase 5 — docs/callcenter/
 * sep_25_implementationplan.md §5 Phase 5, scope item 3). Rendered under
 * `/admin/call-center/overview`, below the CallCenterHub banner + tab strip
 * every other hub page already renders — this adds the §1.3 Normal/Warning/
 * Breached matrix, an extended Today's Activity readout, My Active Intake,
 * and Recent Activity. Read-only: every mutation lives on the row's own queue
 * page, one click away via this page's links.
 */

const KIND_ICON: Record<SlaMatrixRow['kind'], React.ComponentType<{ className?: string }>> = {
  attempt: PhoneCall,
  request: Search,
  offer: Tag,
  ghost: Ghost,
  lister_chase: ShieldQuestion,
  callback: CalendarClock,
};

const KIND_HREF: Record<SlaMatrixRow['kind'], string> = {
  attempt: '/admin/call-center',
  request: '/admin/call-center/requests',
  offer: '/admin/call-center/offers',
  ghost: '/admin/call-center/ghost',
  lister_chase: '/admin/call-center/lister-verification',
  callback: '/admin/call-center/callbacks',
};

function fmtDateTime(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function SlaMatrix({ rows }: { rows: SlaMatrixRow[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3">SLA matrix</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground border-b border-border">
                <th className="py-1.5 pr-3 font-medium">Queue</th>
                <th className="py-1.5 px-3 font-medium text-right">Normal</th>
                <th className="py-1.5 px-3 font-medium text-right">Warning</th>
                <th className="py-1.5 pl-3 font-medium text-right">Breached</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const Icon = KIND_ICON[r.kind];
                return (
                  <tr key={r.kind} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-3">
                      <Link href={KIND_HREF[r.kind]} className="inline-flex items-center gap-2 text-foreground hover:text-primary">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                        {r.label}
                      </Link>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-muted-foreground">{r.normal}</td>
                    <td className={`py-2 px-3 text-right tabular-nums ${r.warning > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-muted-foreground'}`}>
                      {r.warning}
                    </td>
                    <td className={`py-2 pl-3 text-right tabular-nums ${r.breached > 0 ? 'text-red-600 dark:text-red-400 font-medium' : 'text-muted-foreground'}`}>
                      {r.breached}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function TodayActivity({ handled }: { handled: CallCenterWorkstation['handled'] }) {
  const tiles: { label: string; value: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { label: 'Converted', value: handled.conversions, icon: CheckCircle2 },
    { label: 'Find-me handled', value: handled.requests, icon: Search },
    { label: 'Calls logged', value: handled.calls, icon: PhoneCall },
    { label: 'Marked unreachable', value: handled.unreachable, icon: PhoneOff },
    { label: 'Callbacks completed', value: handled.callbacksCompleted, icon: CalendarClock },
  ];
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3">Today&apos;s activity</h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-lg bg-muted/50 p-3">
              <t.icon className="h-4 w-4 text-muted-foreground mb-1.5" />
              <p className="text-lg font-semibold tabular-nums text-foreground leading-none">{t.value.toLocaleString()}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.label}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

const SLA_BADGE: Record<MyActiveIntakeRow['sla_state'], { label: string; className: string }> = {
  breached: { label: 'Breached', className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400' },
  warning: { label: 'Warning', className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400' },
  normal: { label: 'On track', className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' },
};

function MyActiveIntake({ rows }: { rows: MyActiveIntakeRow[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-muted-foreground" /> My active intake
          <span className="text-xs font-normal text-muted-foreground">({rows.length})</span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing you qualified is still open — cleared or all archived.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={r.href}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-foreground truncate">{r.customer}</p>
                    <p className="text-xs text-muted-foreground truncate">{r.listing}</p>
                  </div>
                  <Badge variant="outline" className={`shrink-0 font-medium ${SLA_BADGE[r.sla_state].className}`}>
                    {SLA_BADGE[r.sla_state].label}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RecentActivity({ rows }: { rows: RecentActivityRow[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <History className="h-4 w-4 text-muted-foreground" /> Recent activity
        </h2>
        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No activity logged yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.id} className="text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-foreground font-medium">{r.label}</span>
                  <span className="text-muted-foreground shrink-0">{fmtDateTime(r.at)}</span>
                </div>
                {(r.note || r.actor_name) && (
                  <p className="text-muted-foreground truncate">
                    {r.actor_name ? `${r.actor_name} — ` : ''}{r.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function CallCenterOverview({
  workstation,
  matrix,
  myIntake,
  recentActivity,
}: {
  workstation: CallCenterWorkstation;
  matrix: SlaMatrixRow[];
  myIntake: MyActiveIntakeRow[];
  recentActivity: RecentActivityRow[];
}) {
  return (
    <div className="space-y-4">
      {workstation.sla.total > 0 && (
        <Card className="bg-red-500/5 border-red-500/20 shadow-none">
          <CardContent className="p-3.5 flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
            <AlarmClock className="h-4 w-4 shrink-0" />
            {workstation.sla.total} item{workstation.sla.total === 1 ? '' : 's'} at or past SLA right now.
            <Link href="/admin/call-center?tab=all" className="ml-auto inline-flex items-center gap-1 font-medium hover:underline">
              Work the queue <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SlaMatrix rows={matrix} />
        <TodayActivity handled={workstation.handled} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <MyActiveIntake rows={myIntake} />
        <RecentActivity rows={recentActivity} />
      </div>
    </div>
  );
}
