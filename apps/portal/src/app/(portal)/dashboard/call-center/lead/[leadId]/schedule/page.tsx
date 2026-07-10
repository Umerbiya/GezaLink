import { redirect } from 'next/navigation';
import { getMyProfile, getSchedulingContext } from '@Gezalink/api';
import { SchedulingView } from '@/components/call-center/SchedulingView';

export const metadata = { title: 'Schedule Showing | Gezalink Portal' };

interface PageProps { params: Promise<{ leadId: string }> }

export default async function SchedulePage({ params }: PageProps) {
  const { leadId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const { data, error } = await getSchedulingContext(leadId);
  if (error || !data) {
    // Availability not confirmed (or lead missing) → send back to the lead workflow.
    redirect(`/dashboard/call-center/lead/${leadId}`);
  }

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <SchedulingView leadId={leadId} context={data} />
    </div>
  );
}
