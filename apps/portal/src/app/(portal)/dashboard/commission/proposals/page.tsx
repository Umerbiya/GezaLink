import { redirect } from 'next/navigation';
import { getMyProfile, getCommissionProposals } from '@Gezalink/api';
import { CommissionProposals } from '@/components/commission/CommissionProposals';
import { CommissionTabs } from '@/components/commission/CommissionTabs';

export const metadata = { title: 'Commission Overrides | Gezalink Portal' };

export default async function CommissionProposalsPage() {
  const { data: me } = await getMyProfile();
  if (!me) redirect('/auth/login');
  if (!['super_admin', 'city_admin'].includes(me.role)) redirect('/dashboard');

  const { data: proposals } = await getCommissionProposals();

  return (
    <div className="max-w-6xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CommissionTabs role={me?.role ?? ''} />
      <CommissionProposals role={me?.role ?? ''} proposals={proposals ?? []} />
    </div>
  );
}
