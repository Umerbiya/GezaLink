import Link from 'next/link';
import type { AdvisorDashboard as AdvisorDashboardData, ScheduleItem, PriorityItem } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Users, UserPlus, CalendarCheck, CalendarClock, Tag, AlarmClock,
  BadgeAlert, MessageSquareWarning, ArrowRight, PhoneCall, ListChecks,
} from 'lucide-react';

/**
 * The advisor's dashboard body (docs/advisor/sep_25_implementationplan.md
 * Phase 1, §2.1). Read-only — every mutation lives on the case workspace
 * (Phase 2), one click away via this page's links.
 */

const SLA_STYLE: Record<'breached' | 'warning' | 'normal', string> = {
  breached: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  warning: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  normal: 'bg-muted text-muted-foreground border-transparent',
};

const SLA_LABEL: Record<'breached' | 'warning' | 'normal', string> = {
  breached: 'Breached',
  warning: 'Warning',
  normal: 'On track',
};

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function KpiCard({
  title, value, icon: Icon, href, tone = 'text-foreground',
}: {
  title: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  tone?: string;
}) {
  return (
    <Link href={href}>
      <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors h-full">
        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
          <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
          <Icon className={`h-4 w-4 ${tone}`} />
        </CardHeader>
        <CardContent>
          <div className={`text-2xl font-bold ${tone}`}>{value}</div>
        </CardContent>
      </Card>
    </Link>
  );
}

function ScheduleList({ items }: { items: ScheduleItem[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-muted-foreground" /> Today&apos;s schedule
          <span className="text-xs font-normal text-muted-foreground">({items.length})</span>
        </h2>
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing on the clock today.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <Link
                  href={item.href}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-muted/50"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-xs font-mono text-muted-foreground w-12 shrink-0">
                      {item.at ? fmtTime(item.at) : '—'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm text-foreground truncate">{item.label}</p>
                      <p className="text-xs text-muted-foreground truncate capitalize">{item.subtitle}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className={`shrink-0 font-medium ${SLA_STYLE[item.sla]}`}>
                    {SLA_LABEL[item.sla]}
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

function PriorityQueue({ items }: { items: PriorityItem[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-muted-foreground" /> Priority queue
          <span className="text-xs font-normal text-muted-foreground">({items.length})</span>
        </h2>
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing urgent right now.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <Link
                  href={item.href}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-muted/50"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    {item.kind === 'offer' ? (
                      <Tag className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    ) : (
                      <Users className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm text-foreground truncate">{item.title}</p>
                      <p className="text-xs text-muted-foreground truncate">{item.subtitle}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className={`shrink-0 font-medium ${SLA_STYLE[item.sla]}`}>
                    {SLA_LABEL[item.sla]}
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

export function AdvisorDashboard({ data }: { data: AdvisorDashboardData }) {
  const { cards } = data;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard title="My Active Leads" value={cards.myActiveLeads} icon={Users} href="/admin/advisor/cases" />
        <KpiCard title="New Leads" value={cards.newLeads} icon={UserPlus} href="/admin/advisor/cases" tone="text-indigo-500" />
        <KpiCard title="Availability Pending" value={cards.availabilityPending} icon={CalendarCheck} href="/admin/advisor/availability" tone="text-blue-500" />
        <KpiCard title="Showings Today" value={cards.showingsToday} icon={CalendarClock} href="/admin/advisor/cases" tone="text-blue-500" />
        <KpiCard title="Offers Awaiting Action" value={cards.offersAwaitingAction} icon={Tag} href="/admin/call-center/offers" tone="text-amber-500" />
        <KpiCard title="Follow-ups Due" value={cards.followUpsDue} icon={PhoneCall} href="/admin/advisor/follow-ups" tone="text-amber-500" />
        <KpiCard title="Negotiations" value={cards.negotiations} icon={MessageSquareWarning} href="/admin/call-center/offers" tone="text-indigo-500" />
        <KpiCard title="SLA Breaches" value={cards.leadSlaBreaches + cards.offerSlaBreaches} icon={BadgeAlert} href="/admin/advisor/cases" tone="text-red-500" />
      </div>

      {(cards.leadSlaBreaches > 0 || cards.offerSlaBreaches > 0) && (
        <Card className="bg-red-500/5 border-red-500/20 shadow-none">
          <CardContent className="p-3.5 flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
            <AlarmClock className="h-4 w-4 shrink-0" />
            {cards.leadSlaBreaches} lead{cards.leadSlaBreaches === 1 ? '' : 's'} and {cards.offerSlaBreaches} offer{cards.offerSlaBreaches === 1 ? '' : 's'} past SLA.
            <Link href="/admin/advisor/cases" className="ml-auto inline-flex items-center gap-1 font-medium hover:underline">
              Work the queue <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ScheduleList items={data.schedule} />
        <PriorityQueue items={data.priorityQueue} />
      </div>
    </div>
  );
}
