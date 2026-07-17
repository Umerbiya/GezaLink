import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile, getBoostPackages, getBoostBankAccounts } from '@Gezalink/api';
import { BoostPricingManager } from '@/components/settings/BoostPricingManager';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

export const metadata = {
  title: 'Boost Pricing | Gezalink Portal',
};

export default async function BoostPackagesPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') {
    redirect('/dashboard');
  }

  const [packagesRes, banksRes] = await Promise.all([getBoostPackages(), getBoostBankAccounts()]);

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/system-config">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Boost Pricing</h1>
          <p className="text-sm text-muted-foreground">Define the durations, prices, and payout bank accounts owners see when boosting a listing.</p>
        </div>
      </div>

      {packagesRes.error || banksRes.error ? (
        <div className="p-4 border border-red-500/20 bg-red-500/10 text-red-400 rounded-lg">
          Could not load boost pricing. {packagesRes.error?.message || banksRes.error?.message}
        </div>
      ) : (
        <BoostPricingManager initialPackages={packagesRes.data ?? []} initialBankAccounts={banksRes.data ?? []} />
      )}
    </div>
  );
}
