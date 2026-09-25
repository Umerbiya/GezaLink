import { redirect } from 'next/navigation';
import {
  getMyProfile,
  getCallCenterInteractions,
  getInteractionAgentOptions,
  getCallCenterWorkstation,
  type InteractionKind,
} from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { InteractionsPanel, type InteractionsInitialFilters } from '@/components/call-center/InteractionsPanel';

export const metadata = { title: 'Interactions | Gezalink Portal' };

/**
 * Interactions history (Phase 6 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 6, scope item 1). Mirrors the /customers rule in middleware.ts and
 * ROLES in call-center-interactions.ts — three layers that must agree, of
 * which the server action is the real one.
 */
const ROLES = ['super_admin', 'call_center_agent', 'advisor'];

const KIND_VALUES: InteractionKind[] = ['attempt', 'callback', 'on_behalf', 'advisor_action', 'lister_chase'];

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(v: string | string[] | undefined): string | undefined {
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
}

export default async function InteractionsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin');

  const sp = await searchParams;
  const kindParam = first(sp.kind);
  const filters: InteractionsInitialFilters = {
    kind: kindParam && (KIND_VALUES as string[]).includes(kindParam) ? (kindParam as InteractionKind) : undefined,
    agentId: first(sp.agent),
    from: first(sp.from),
    to: first(sp.to),
    outcome: first(sp.outcome),
    customerIdentityId: first(sp.customer),
    customerLabel: first(sp.customerLabel),
    leadId: first(sp.lead),
    propertyId: first(sp.property),
    propertyLabel: first(sp.propertyLabel),
  };

  const [interactionsRes, agentsRes, hubRes] = await Promise.all([
    getCallCenterInteractions({
      kind: filters.kind,
      agentId: filters.agentId,
      from: filters.from,
      to: filters.to,
      outcome: filters.outcome,
      customerIdentityId: filters.customerIdentityId,
      leadId: filters.leadId,
      propertyId: filters.propertyId,
    }),
    getInteractionAgentOptions(),
    // Returns UNAUTHORIZED for an advisor, and CallCenterHub renders nothing for
    // a null summary — deliberate, matching every other advisor-reachable page
    // under /admin/call-center.
    getCallCenterWorkstation(),
  ]);

  if (interactionsRes.error) {
    return <div className="p-6 text-destructive">Failed to load interaction history: {interactionsRes.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <InteractionsPanel
        initialRows={interactionsRes.data!.rows}
        initialNextCursor={interactionsRes.data!.nextCursor}
        initialFilters={filters}
        agentOptions={agentsRes.data ?? []}
      />
    </div>
  );
}
