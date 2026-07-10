import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getContactAttemptDetail } from '@Gezalink/api';
import { ContactAttemptDetail } from '@/components/call-center/ContactAttemptDetail';

export const metadata = { title: 'Contact Request | Gezalink Portal' };

interface PageProps { params: Promise<{ attemptId: string }> }

export default async function ContactAttemptPage({ params }: PageProps) {
  const { attemptId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const { data, error } = await getContactAttemptDetail(attemptId);
  if (error || !data) notFound();

  return (
    <div className="max-w-5xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ContactAttemptDetail attempt={data} />
    </div>
  );
}
