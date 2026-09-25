import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getLeadForQualification, getCustomerCaseSummary, getCallCenterSubCities } from '@Gezalink/api';
import { LeadWorkflow } from '@/components/call-center/LeadWorkflow';
import { PipelineProgress } from '@/components/call-center/PipelineProgress';

export const metadata = { title: 'Case Workspace | Gezalink Portal' };

interface PageProps { params: Promise<{ leadId: string }> }

/**
 * The advisor case workspace (Phase 2 — docs/advisor/sep_25_implementationplan.md
 * §2.3, §4 Phase 2). Deliberately NOT a role branch on
 * /admin/call-center/lead/[leadId] — same page, but reached at its own route
 * and passing viewerRole="advisor" through to LeadWorkflow so
 * LeadQualification amends (never re-qualifies, plan §2.3) and hides the
 * reassign-self action. getLeadForQualification itself is the real gate now
 * (ensureCaseAccess scopes an advisor to owning_advisor_id = actor.id) — the
 * role check here just keeps an oversight admin from landing on an empty
 * "my case" view, mirroring the dashboard page's own pattern.
 */
export default async function AdvisorCasePage({ params }: PageProps) {
  const { leadId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data, error } = await getLeadForQualification(leadId);
  if (error || !data) notFound();

  const [summaryRes, subCityRes] = await Promise.all([
    data.customer_identity_id ? getCustomerCaseSummary(data.customer_identity_id) : Promise.resolve(null),
    getCallCenterSubCities(),
  ]);

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PipelineProgress status={data.status} />
      <LeadWorkflow
        lead={data}
        customerSummary={summaryRes?.data ?? null}
        subCities={subCityRes.data ?? []}
        viewerRole="advisor"
      />
    </div>
  );
}
