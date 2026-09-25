import Link from 'next/link';
import type { MyTasksSummary, TaskRow } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import {
  ClipboardList, CalendarClock, PhoneOff, UserSearch, UserCog, ShieldQuestion, AlarmClock,
} from 'lucide-react';

/**
 * My Tasks (Phase 6 — docs/callcenter/sep_25_implementationplan.md §5 Phase 6,
 * scope item 2). "What is on my plate" — seven buckets from
 * getMyCallCenterTasks, each a plain list of links into the row's real screen.
 * Read-only, same posture as CallCenterOverview: every action a bucket implies
 * (qualify, call back, resolve a chase) lives on the screen the row links to,
 * not here.
 */

const BUCKETS: {
  key: keyof MyTasksSummary;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  empty: string;
}[] = [
  { key: 'callbacks_due', label: 'Callbacks due', icon: CalendarClock, empty: 'Nothing due or overdue.' },
  { key: 'escalations', label: 'Escalations', icon: AlarmClock, empty: 'Nothing you qualified has escalated.' },
  { key: 'qualification_pending', label: 'Qualification pending', icon: ClipboardList, empty: 'Nothing you converted is waiting to be qualified.' },
  { key: 'unreachable_followups', label: 'Unreachable follow-ups', icon: PhoneOff, empty: 'No open follow-ups.' },
  { key: 'missing_contact_details', label: 'Missing contact details', icon: UserSearch, empty: 'Every pending request in your cities has a contact captured.' },
  { key: 'advisor_assignment_pending', label: 'Advisor assignment pending', icon: UserCog, empty: 'Every lead you qualified has an owning advisor.' },
  { key: 'offer_verification', label: 'Offer verification', icon: ShieldQuestion, empty: "None of your offers are waiting on a lister chase." },
];

function fmtDateTime(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function TaskBucket({
  label,
  icon: Icon,
  rows,
  empty,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  rows: TaskRow[];
  empty: string;
}) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted-foreground" /> {label}
          <span className="text-xs font-normal text-muted-foreground">({rows.length})</span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">{empty}</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={r.href}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-foreground truncate">{r.label}</p>
                    <p className="text-xs text-muted-foreground truncate">{r.detail}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground whitespace-nowrap">{fmtDateTime(r.at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function MyTasksPanel({ summary }: { summary: MyTasksSummary }) {
  const total = BUCKETS.reduce((sum, b) => sum + summary[b.key].length, 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-primary" /> My Tasks
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {total === 0
            ? 'Nothing open across your qualified leads, callbacks or chases.'
            : `${total} item${total === 1 ? '' : 's'} across your own open work — nothing here is another agent's.`}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {BUCKETS.map((b) => (
          <TaskBucket key={b.key} label={b.label} icon={b.icon} rows={summary[b.key]} empty={b.empty} />
        ))}
      </div>
    </div>
  );
}
