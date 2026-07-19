import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getLeadForQualification } from '@Gezalink/api';
import { LeadWorkflow } from '@/components/call-center/LeadWorkflow';
import { PipelineProgress } from '@/components/call-center/PipelineProgress';

export const metadata = { title: 'Qualify Lead | Gezalink Portal' };

interface PageProps { params: Promise<{ leadId: string }> }

export default async function QualifyLeadPage({ params }: PageProps) {
  const { leadId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const { data, error } = await getLeadForQualification(leadId);
  if (error || !data) notFound();

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PipelineProgress status={data.status} />
      <LeadWorkflow lead={data} />
    </div>
  );
}
