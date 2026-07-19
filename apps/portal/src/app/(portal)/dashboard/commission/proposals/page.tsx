import { getMyProfile, getCommissionProposals } from '@Gezalink/api';
import { CommissionProposals } from '@/components/commission/CommissionProposals';
import { CommissionTabs } from '@/components/commission/CommissionTabs';

export const metadata = { title: 'Commission Overrides | Gezalink Portal' };

export default async function CommissionProposalsPage() {
  const [{ data: me }, { data: proposals }] = await Promise.all([
    getMyProfile(),
    getCommissionProposals(),
  ]);

  return (
    <div className="max-w-4xl mx-auto py-2">
      <CommissionTabs role={me?.role ?? ''} />
      <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Commission Overrides</h1>
        <p className="text-sm text-muted-foreground">
          {me?.role === 'city_admin'
            ? 'Propose a commission override for your city — Super Admin approval required.'
            : 'Review and approve city-level commission-override proposals.'}
        </p>
      </div>
      <CommissionProposals role={me?.role ?? ''} proposals={proposals ?? []} />
      </div>
    </div>
  );
}
