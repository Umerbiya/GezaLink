'use client';

import { useState } from 'react';
import type { ComponentType } from 'react';
import { formatETB } from '@Gezalink/core-sdk';
import type { LeadForQualification, CustomerCaseSummary, CallCenterSubCity } from '@Gezalink/api';
import { pipelineIndex } from '@/components/call-center/PipelineProgress';
import { LeadQualification } from '@/components/call-center/LeadQualification';
import { AvailabilityStep } from '@/components/call-center/AvailabilityStep';
import { ScheduleStep } from '@/components/call-center/ScheduleStep';
import { OfferOnBehalfPanel } from '@/components/call-center/OfferOnBehalfPanel';
import { CloseCasePanel } from '@/components/call-center/CloseCasePanel';
import { CustomerHistoryPanel } from '@/components/call-center/CustomerHistoryPanel';
import { ScheduleCallbackPanel } from '@/components/call-center/ScheduleCallbackPanel';
import { BackButton } from '@/components/ui/back-button';
import { cn } from '@/lib/utils';
import { ClipboardCheck, Home, CalendarCheck, CheckCircle2 } from 'lucide-react';

type Tab = 'qualify' | 'availability' | 'schedule';

// Steps live as tabs on one page (not separate routes) so finishing one step
// never bounces the operator through a redirect back to an earlier step.
function defaultTab(status: string): Tab {
  const idx = pipelineIndex(status);
  if (idx < 2) return 'qualify';
  if (idx === 2) return 'availability';
  if (idx === 3) return 'schedule'; // availability_confirmed — the actionable booking window
  return 'availability'; // showing_scheduled / negotiating / … — outcome lives on Availability
}

export function LeadWorkflow({
  lead,
  customerSummary,
  subCities,
  viewerRole,
}: {
  lead: LeadForQualification;
  /** Phase 3 — the customer's other cases, for the left-column history panel. Null when unlinked. */
  customerSummary?: CustomerCaseSummary | null;
  /** Phase 3 — feeds the "find me something else" sub-city picker. */
  subCities?: CallCenterSubCity[];
  /** Phase 2 (advisor) — passed through to LeadQualification so the case owner
   *  amends rather than re-qualifies (plan §2.3). Undefined for the call-center cockpit. */
  viewerRole?: string;
}) {
  const idx = pipelineIndex(lead.status);
  const qualified = idx >= 2;
  const canSchedule = idx >= 3;
  const [tab, setTab] = useState<Tab>(() => defaultTab(lead.status));

  const main = (
    <div className="space-y-5">
      {/* Qualify, Check availability, and Schedule are separate steps — switch
          between them here rather than scrolling through all three stacked, or
          navigating to separate pages that can bounce back on refresh. */}
      <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-muted/30 p-1">
        <TabButton active={tab === 'qualify'} done={qualified} icon={ClipboardCheck} onClick={() => setTab('qualify')}>
          Qualify
        </TabButton>
        <TabButton
          active={tab === 'availability'}
          done={canSchedule}
          icon={Home}
          disabled={!qualified}
          onClick={() => qualified && setTab('availability')}
        >
          Check availability
        </TabButton>
        <TabButton
          active={tab === 'schedule'}
          done={idx >= 4}
          icon={CalendarCheck}
          disabled={!canSchedule}
          onClick={() => canSchedule && setTab('schedule')}
        >
          Schedule
        </TabButton>
      </div>

      {tab === 'qualify' && (
        <LeadQualification lead={lead} subCities={subCities ?? []} onQualified={() => setTab('availability')} viewerRole={viewerRole} />
      )}
      {tab === 'availability' && <AvailabilityStep lead={lead} onScheduleClick={() => setTab('schedule')} />}
      {/* Booking AND rescheduling both live here (Phase 6) — the standalone
          /schedule and /reschedule routes were deleted, so this tab is the single
          scheduling surface rather than one of three. */}
      {tab === 'schedule' && <ScheduleStep lead={lead} onBooked={() => setTab('availability')} />}

      {/* §3 Path A (Phase 6): the showing is done but no offer exists — let the
          agent create one on the tenant's behalf. Always visible (not tab-bound)
          so it can't be missed after a completed visit. */}
      {lead.showing_status === 'completed' && <OfferOnBehalfPanel lead={lead} />}

      {/* Phase 4 — same "always reachable, below the tabs" placement as
          CloseCasePanel, for the same reason: an agent on the phone should not
          have to hunt for it. Hidden once the case is terminal — nothing to
          call back about on a converted or archived lead. */}
      {!['converted', 'archived'].includes(lead.status) && (
        <ScheduleCallbackPanel context={{ kind: 'lead', leadId: lead.id }} />
      )}

      {/* Phase 5 — closing is not a pipeline step, it is the admission that the
          pipeline stopped, so it sits below the tabs rather than inside one and is
          always reachable. On an already-closed case this renders what was
          recorded instead of the form. */}
      <CloseCasePanel lead={lead} />
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <BackButton
          href={viewerRole === 'advisor' ? '/admin/advisor/cases' : '/admin/call-center'}
          label={viewerRole === 'advisor' ? 'Back to my cases' : 'Back to queue'}
        />
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Lead workflow</h1>
          <p className="truncate text-sm text-muted-foreground">
            {lead.listing.title} · {lead.listing.city} · {lead.listing.sub_city} · {formatETB(lead.listing.price)}
          </p>
        </div>
      </div>

      {/* Phase 3 (§5 scope item 3) — the customer's other cases, ALREADY built
          for the 360 page, now also rendered inline as a left column rather
          than behind a link an agent has to remember to click. Only takes a
          column on wide screens; the workflow itself is unchanged. */}
      {customerSummary ? (
        <div className="grid gap-5 lg:grid-cols-[280px_1fr] items-start">
          <div className="lg:sticky lg:top-4">
            <CustomerHistoryPanel summary={customerSummary} excludeLeadId={lead.id} />
          </div>
          {main}
        </div>
      ) : main}
    </div>
  );
}

function TabButton({
  active,
  disabled,
  done,
  icon: Icon,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  done?: boolean;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? 'Complete the previous step first' : undefined}
      className={cn(
        'flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
        active ? 'bg-card text-foreground shadow-sm ring-1 ring-foreground/10' : 'text-muted-foreground hover:text-foreground',
        disabled && 'cursor-not-allowed opacity-50 hover:text-muted-foreground',
      )}
    >
      {done ? <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : <Icon className="h-4 w-4" />}
      {children}
    </button>
  );
}
