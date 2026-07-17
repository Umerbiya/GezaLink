import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getContactAttemptDetail } from '@Gezalink/api';
import { ContactAttemptDetail } from '@/components/call-center/ContactAttemptDetail';
import { PipelineProgress } from '@/components/call-center/PipelineProgress';

export const metadata = { title: 'Contact Request | Gezalink Portal' };

interface PageProps { params: Promise<{ attemptId: string }> }

export default async function ContactAttemptPage({ params }: PageProps) {
  const { attemptId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const { data, error } = await getContactAttemptDetail(attemptId);
  if (error || !data) notFound();

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PipelineProgress status={data.status === 'converted' ? 'new' : 'contact'} />
      <ContactAttemptDetail attempt={data} />
    </div>
  );
}
