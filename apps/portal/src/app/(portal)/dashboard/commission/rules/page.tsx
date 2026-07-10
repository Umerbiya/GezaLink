import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getMyProfile, getCommissionRules, listCities } from '@Gezalink/api';
import { CommissionRuleManager } from '@/components/system/CommissionRuleManager';

export const metadata = { title: 'Commission Rules | Gezalink Portal' };

export default async function CommissionRulesPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') redirect('/dashboard');

  const [{ data: rules, error }, { data: cities }] = await Promise.all([
    getCommissionRules(),
    listCities(),
  ]);

  if (error || !rules) {
    return (
      <div className="p-6 text-red-400">Failed to load commission rules: {error?.message ?? 'Unknown error'}</div>
    );
  }

  const cityOptions = (cities ?? []).map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="max-w-5xl mx-auto space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <Link
        href="/dashboard/commission"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Back to commission settings
      </Link>
      <CommissionRuleManager initialRules={rules} cities={cityOptions} />
    </div>
  );
}
