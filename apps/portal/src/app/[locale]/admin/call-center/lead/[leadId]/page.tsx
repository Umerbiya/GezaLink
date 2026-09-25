import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getLeadForQualification, getCustomerCaseSummary, getCallCenterSubCities } from '@Gezalink/api';
import { LeadWorkflow } from '@/components/call-center/LeadWorkflow';
import { PipelineProgress } from '@/components/call-center/PipelineProgress';

export const metadata = { title: 'Qualify Lead | Gezalink Portal' };

interface PageProps { params: Promise<{ leadId: string }> }

export default async function QualifyLeadPage({ params }: PageProps) {
  const { leadId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const { data, error } = await getLeadForQualification(leadId);
  if (error || !data) notFound();

  // Phase 3 (intake depth) — the left-column history panel and the "find me
  // something else" sub-city picker both need data the base fetch above
  // doesn't carry.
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
      />
    </div>
  );
}
