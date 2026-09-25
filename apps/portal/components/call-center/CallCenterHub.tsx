'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { CallCenterWorkstation } from '@Gezalink/api';
import { PhoneCall, Search, Tag, Ghost, ShieldQuestion, CheckCircle2, PhoneForwarded, AlarmClock, UserSearch, Inbox as InboxIcon, CalendarClock, LayoutDashboard, History, ClipboardList, Settings } from 'lucide-react';
import { Input } from '@/components/ui/input';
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
 * WHY THE LOOKUP BOX LIVES IN THE CHROME (Phase 1 — docs/callcenter/
 * sep_25_implementationplan.md §3.1). Identification is step 2 of the job and
 * happens mid-call, on whichever queue the agent happens to be looking at. Making
 * them navigate to the customer directory first, then type, costs the seconds
 * when the caller is actually on the line — so the box rides the chrome that is
 * already on all five queues and submits to the directory, which stays the one
 * place the search itself lives.
 *
 * WHY THE BANNER TILES DO NOT CLICK. They look like the StatTiles on the queues
 * below them but deliberately are not: a StatTile promises that clicking it
 * filters the table to exactly the number shown, and these three numbers span
 * five different tables. Making them buttons would break that contract on the one
 * screen where both patterns sit together.
 *
 * WHY `ALL` IS A QUERY PARAM, NOT A ROUTE (Phase 2 — docs/callcenter/
 * sep_25_implementationplan.md §5 Phase 2 / §8.2 0.6). `/admin/call-center?tab=all`
 * reuses the Call Requests page's own route rather than minting `/inbox` — a route
 * rename invalidates every revalidatePath target, `<Link>` and ROUTE_RULES prefix
 * for zero operator-visible benefit (§2.1). Because it shares a pathname with Call
 * Requests, prefix-matching `pathname` alone can't tell the two apart — the root
 * page reads `?tab=` server-side (Next's async `searchParams` prop) and passes
 * `activeTab="all"` down, rather than this (client) component calling
 * `useSearchParams` itself, which would force a `<Suspense>` boundary onto every
 * one of the nine pages that render this chrome for a param only one of them ever
 * sets.
 *
 * WHY DASHBOARD IS A LINK NEXT TO THE LOOKUP BOX, NOT A TAB (Phase 5 —
 * sep_25_implementationplan.md §5 Phase 5). Same reasoning as Customers: it is
 * not a queue and carries no count, so it does not belong in the tab strip —
 * see NON_QUEUE_SECTIONS.
 */

/** Under /admin/call-center, but not behind any tab. */
const NON_QUEUE_SECTIONS = ['customers', 'overview', 'interactions', 'tasks', 'settings'];

export interface HubTab {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  count: number;
  /** Highlight the badge — this queue has work that is past, or about to pass, an SLA. */
  urgent?: boolean;
}

const ALL_TAB_HREF = '/admin/call-center?tab=all';

export function CallCenterHub({
  summary,
  activeTab,
  role,
}: {
  summary: CallCenterWorkstation | null;
  /** Set only by the root call-center page, from its own `?tab=` searchParams. */
  activeTab?: 'all';
  /** Phase 7 — gates the Settings link, which is super_admin-only (§8.2 0.6).
   *  Optional: pages that don't pass it just don't show the link, same as
   *  today. */
  role?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [lookup, setLookup] = useState('');

  // Roles that reach a single hub page directly (an advisor or an overseeing
  // admin on the offer queue) get no summary back from the server action, and so
  // get no chrome — a tab strip whose other four tabs all 403 would be worse than
  // none. See the offers page.
  if (!summary) return null;

  const { counts, sla } = summary;
  const queueTabs: HubTab[] = [
    { name: 'Call Requests', href: '/admin/call-center', icon: PhoneCall, count: counts.attempts, urgent: sla.attemptsExpiring > 0 },
    { name: 'Property Requests', href: '/admin/call-center/requests', icon: Search, count: counts.requests, urgent: sla.requestsAging > 0 },
    { name: 'Offer Queue', href: '/admin/call-center/offers', icon: Tag, count: counts.offers, urgent: sla.offersBreached > 0 },
    { name: 'Ghost Queue', href: '/admin/call-center/ghost', icon: Ghost, count: counts.ghost },
    { name: 'Lister Verification', href: '/admin/call-center/lister-verification', icon: ShieldQuestion, count: counts.listerVerification, urgent: sla.chasesOverdue > 0 },
    // Phase 4 — assigned, not pooled: this count is the actor's OWN open
    // callbacks (platform-wide for super_admin), unlike every other tab here.
    { name: 'Callbacks', href: '/admin/call-center/callbacks', icon: CalendarClock, count: counts.callbacks, urgent: sla.callbacksOverdue > 0 },
  ];
  // A row-count total across the five sources getUnifiedInboxRows actually
  // unions, not a sixth server round-trip. Callbacks are deliberately EXCLUDED
  // from this sum (and from the All table itself) — a tab badge that disagreed
  // with the list it opens would be worse than no badge (see this file's own
  // header comment), and the unified read model doesn't project callback rows.
  const allTab: HubTab = {
    name: 'All',
    href: ALL_TAB_HREF,
    icon: InboxIcon,
    count: counts.attempts + counts.requests + counts.offers + counts.ghost + counts.listerVerification,
    // Same exclusion as the count above — an overdue callback must not redden
    // a tab whose table has no callback row to show for it.
    urgent: sla.attemptsExpiring + sla.requestsAging + sla.offersBreached + sla.chasesOverdue > 0,
  };
  const tabs: HubTab[] = [allTab, ...queueTabs];

  // Longest matching href wins, so /requests doesn't also light up the bare
  // /admin/call-center tab. Hub sections that are NOT queues are excluded first:
  // the customer directory (Phase 1) lives under /admin/call-center but is no
  // tab's destination, and without this it would light "Call Requests" — a tab
  // strip pointing at a screen the agent is not on.
  const inNonQueueSection = NON_QUEUE_SECTIONS.some((seg) =>
    pathname.includes(`/admin/call-center/${seg}`),
  );
  // The All tab shares Call Requests' own pathname (see the file-header comment
  // on why), so pathname-prefix matching alone can't tell them apart — checked
  // FIRST so the caller-supplied `activeTab` wins over the Call Requests match.
  const activeHref = inNonQueueSection
    ? undefined
    : activeTab === 'all'
      ? ALL_TAB_HREF
      : queueTabs
          .filter((t) => pathname.includes(t.href))
          .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = lookup.trim();
            if (q) router.push(`/admin/call-center/customers?q=${encodeURIComponent(q)}`);
          }}
          className="flex-1"
        >
          <div className="relative">
            <UserSearch className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
              placeholder="Look a caller up — phone, WhatsApp, Telegram or name"
              aria-label="Look a customer up"
              autoComplete="off"
              className="h-9 pl-8"
            />
          </div>
        </form>
        {/* Phase 5/6 — no tab, same reasoning NON_QUEUE_SECTIONS gives Customers:
            not a queue, so none of these belong in the tab strip below. */}
        <Link
          href="/admin/call-center/overview"
          className={cn(
            'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium transition-colors',
            pathname.includes('/admin/call-center/overview')
              ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted',
          )}
        >
          <LayoutDashboard className="h-4 w-4" />
          Dashboard
        </Link>
        <Link
          href="/admin/call-center/interactions"
          className={cn(
            'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium transition-colors',
            pathname.includes('/admin/call-center/interactions')
              ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted',
          )}
        >
          <History className="h-4 w-4" />
          Interactions
        </Link>
        <Link
          href="/admin/call-center/tasks"
          className={cn(
            'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium transition-colors',
            pathname.includes('/admin/call-center/tasks')
              ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted',
          )}
        >
          <ClipboardList className="h-4 w-4" />
          My Tasks
        </Link>
        {role === 'super_admin' && (
          <Link
            href="/admin/call-center/settings"
            className={cn(
              'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium transition-colors',
              pathname.includes('/admin/call-center/settings')
                ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted',
            )}
          >
            <Settings className="h-4 w-4" />
            Settings
          </Link>
        )}
      </div>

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
          detail={`${counts.attempts} requests · ${counts.ghost} ghosted · ${counts.listerVerification} chases · ${counts.callbacks} callbacks`}
        />
        <Summary
          icon={AlarmClock}
          tone={sla.total > 0 ? 'red' : 'neutral'}
          value={sla.total}
          label="SLA warnings"
          detail={
            sla.total === 0
              ? 'Nothing is breaching right now'
              : `${sla.attemptsExpiring} expiring · ${sla.offersBreached} breached · ${sla.chasesOverdue} overdue · ${sla.requestsAging} aging · ${sla.callbacksOverdue} callbacks overdue`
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
