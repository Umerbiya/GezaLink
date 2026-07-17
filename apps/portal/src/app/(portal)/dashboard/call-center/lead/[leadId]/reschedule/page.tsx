import { redirect } from 'next/navigation';
import { getMyProfile, getRescheduleContext, type SchedulingContext } from '@Gezalink/api';
import { SchedulingView } from '@/components/call-center/SchedulingView';

export const metadata = { title: 'Reschedule Showing | Gezalink Portal' };

interface PageProps { params: Promise<{ leadId: string }> }

export default async function ReschedulePage({ params }: PageProps) {
  const { leadId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const { data, error } = await getRescheduleContext(leadId);
  if (error || !data) {
    // No scheduled showing to move (or lead missing) → back to the lead workflow.
    redirect(`/dashboard/call-center/lead/${leadId}`);
  }

  // Adapt the reschedule context to the calendar's SchedulingContext shape; the
  // assignee is fixed (the already-assigned rep), so it's never a fallback here.
  const context: SchedulingContext = {
    escalate: false,
    reason: null,
    assignee: { name: data.assignee.name, role: data.assignee.role, isFallback: false, fallbackReason: null },
    slots: data.slots,
    lead: data.lead,
  };

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <SchedulingView
        leadId={leadId}
        context={context}
        reschedule={{ showingId: data.showingId, currentSlotKey: data.currentSlotKey }}
      />
    </div>
  );
}
