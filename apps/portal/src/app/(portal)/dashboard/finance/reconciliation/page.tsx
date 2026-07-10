import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { ReconciliationView } from '@/components/finance/ReconciliationView';

export const metadata = { title: 'Bank Reconciliation | Gezalink Portal' };

export default async function ReconciliationPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  return (
    <div className="max-w-5xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ReconciliationView />
    </div>
  );
}
