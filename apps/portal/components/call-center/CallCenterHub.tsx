'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { CallCenterWorkstation } from '@Gezalink/api';
import { PhoneCall, Search, Tag, Ghost, ShieldQuestion, CheckCircle2, PhoneForwarded, AlarmClock } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The Call Center HUB chrome (Phase 6 — third-order review §17 Phase 6; first
 * audit C0.2 + C5.1; Sep-22 audit §A.1 and §D.1). One banner + one tab strip,
 * rendered by all five queue pages.
 *
 * WHY A TAB STRIP AND NOT FIVE SIDEBAR ENTRIES. The five queues are one job — an
 * agent moves between them continuously during a shift — but the sidebar listed
 * four of them as unrelated top-level destinations with no counts, so "where is
 * the work right now" could only be answered by visiting each in turn. Tabs put
 * the five counts on every one of them, and the sidebar keeps a single Call Center
 * entry. (The Phase 4 strip that introduced this component already carried two of
 * the five and said in its own comment that Phase 6 would fold in the rest.)
 *
 * WHY THE BANNER TILES DO NOT CLICK. They look like the StatTiles on the queues
 * below them but deliberately are not: a StatTile promises that clicking it
 * filters the table to exactly the number shown, and these three numbers span
 * five different tables. Making them buttons would break that contract on the one
 * screen where both patterns sit together.
 */

export interface HubTab {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  count: number;
  /** Highlight the badge — this queue has work that is past, or about to pass, an SLA. */
  urgent?: boolean;
}

export function CallCenterHub({ summary }: { summary: CallCenterWorkstation | null }) {
  const pathname = usePathname();

  // Roles that reach a single hub page directly (an advisor or an overseeing
  // admin on the offer queue) get no summary back from the server action, and so
  // get no chrome — a tab strip whose other four tabs all 403 would be worse than
  // none. See the offers page.
  if (!summary) return null;

  const { counts, sla } = summary;
  const tabs: HubTab[] = [
    { name: 'Call Requests', href: '/admin/call-center', icon: PhoneCall, count: counts.attempts, urgent: sla.attemptsExpiring > 0 },
    { name: 'Property Requests', href: '/admin/call-center/requests', icon: Search, count: counts.requests, urgent: sla.requestsAging > 0 },
    { name: 'Offer Queue', href: '/admin/call-center/offers', icon: Tag, count: counts.offers, urgent: sla.offersBreached > 0 },
    { name: 'Ghost Queue', href: '/admin/call-center/ghost', icon: Ghost, count: counts.ghost },
    { name: 'Lister Verification', href: '/admin/call-center/lister-verification', icon: ShieldQuestion, count: counts.listerVerification, urgent: sla.chasesOverdue > 0 },
  ];

  // Longest matching href wins, so /requests doesn't also light up the bare
  // /admin/call-center tab.
  const activeHref = tabs
    .filter((t) => pathname.includes(t.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Summary
          icon={CheckCircle2}
          tone="emerald"
          value={summary.handledToday}
          label="Handled by you today"
          detail={`${summary.handled.conversions} converted · ${summary.handled.requests} briefs · ${summary.handled.calls} calls logged`}
        />
        <Summary
          icon={PhoneForwarded}
          tone="neutral"
          value={summary.waitingOnCall}
          label="Waiting on a call"
          detail={`${counts.attempts} requests · ${counts.ghost} ghosted · ${counts.listerVerification} chases`}
        />
        <Summary
          icon={AlarmClock}
          tone={sla.total > 0 ? 'red' : 'neutral'}
          value={sla.total}
          label="SLA warnings"
          detail={
            sla.total === 0
              ? 'Nothing is breaching right now'
              : `${sla.attemptsExpiring} expiring · ${sla.offersBreached} breached · ${sla.chasesOverdue} overdue · ${sla.requestsAging} aging`
          }
        />
      </div>

      <div className="w-full border-b border-border">
        <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.href === activeHref;
            return (
              <Link
                key={tab.name}
                href={tab.href}
                className={cn(
                  'relative flex items-center gap-2 whitespace-nowrap pb-3 text-sm font-medium transition-colors',
                  isActive ? 'text-indigo-500' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                {tab.name}
                {tab.count > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[11px] font-semibold',
                      tab.urgent
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                        : 'bg-indigo-500/10 text-indigo-500',
                    )}
                  >
                    {tab.count}
                  </span>
                )}
                {isActive && <div className="absolute -bottom-px left-0 right-0 h-0.5 rounded-t-full bg-indigo-500" />}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const TONE_CLASSES: Record<'neutral' | 'emerald' | 'red', string> = {
  neutral: 'text-foreground bg-muted',
  emerald: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
  red: 'text-red-600 bg-red-500/10 dark:text-red-400',
};

function Summary({
  icon: Icon,
  tone,
  value,
  label,
  detail,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: 'neutral' | 'emerald' | 'red';
  value: number;
  label: string;
  detail: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-card p-3.5 ring-1 ring-foreground/10">
      <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', TONE_CLASSES[tone])}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <p className="text-xl font-semibold leading-none tabular-nums text-foreground">{value.toLocaleString()}</p>
        <p className="mt-1 text-xs font-medium text-foreground">{label}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}
