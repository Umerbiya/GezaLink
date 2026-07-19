import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile, getCompanyPaymentAccounts, listCities } from '@Gezalink/api';
import { PaymentAccountsManager } from '@/components/settings/PaymentAccountsManager';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

export const metadata = {
  title: 'Payment Accounts | Gezalink Portal',
};

export default async function PaymentAccountsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') {
    redirect('/dashboard');
  }

  const [accountsRes, citiesRes] = await Promise.all([getCompanyPaymentAccounts(), listCities()]);

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/system-config">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Payment Accounts</h1>
          <p className="text-sm text-muted-foreground">
            Bank &amp; wallet accounts reps confirm with buyers/tenants at Deal Closure, per city.
          </p>
        </div>
      </div>

      {accountsRes.error ? (
        <div className="p-4 border border-red-500/20 bg-red-500/10 text-red-400 rounded-lg">
          Could not load payment accounts. {accountsRes.error.message}
        </div>
      ) : (
        <PaymentAccountsManager
          initialAccounts={accountsRes.data ?? []}
          cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        />
      )}
    </div>
  );
}
