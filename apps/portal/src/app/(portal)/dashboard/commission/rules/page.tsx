import { redirect } from 'next/navigation';
import { getMyProfile, getCommissionRules, listCities } from '@Gezalink/api';
import { CommissionRuleManager } from '@/components/system/CommissionRuleManager';
import { CommissionTabs } from '@/components/commission/CommissionTabs';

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
    <div className="max-w-5xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <CommissionTabs role={actor.role} />
      <CommissionRuleManager initialRules={rules} cities={cityOptions} />
    </div>
  );
}
