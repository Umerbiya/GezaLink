import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getVerificationDetail } from '@Gezalink/api';
import { VerificationDetailView } from '@/components/finance/VerificationDetailView';

export const metadata = { title: 'Verify Deal | Gezalink Portal' };

interface PageProps { params: Promise<{ transactionId: string }> }

export default async function VerificationDetailPage({ params }: PageProps) {
  const { transactionId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/admin');

  const { data, error } = await getVerificationDetail(transactionId);
  if (error || !data) notFound();

  return (
    <div className="max-w-5xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <VerificationDetailView
        deal={data}
        canVerify={actor.role === 'city_finance'}
        isSuperAdmin={actor.role === 'super_admin'}
        canApproveVariance={['city_admin', 'super_admin'].includes(actor.role)}
      />
    </div>
  );
}
