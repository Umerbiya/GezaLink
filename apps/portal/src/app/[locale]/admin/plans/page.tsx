import { getMyProfile } from '@Gezalink/api';
import { listPlansAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { PlansView } from '@/components/billing/PlansView';

export const metadata = { title: 'Plans | Gezalink Portal' };

export default async function PlansPage() {
  const [plans, me] = await Promise.all([listPlansAction(), getMyProfile()]);
  if (plans.error) return <BillingUnavailable what="The plans" code={plans.error.code} />;
  // `plan.manage` is Admin only: the action refuses anyone else, this only decides whether the controls are shown (Finance reads).
  const canEdit = me.data?.role === 'admin';
  return (
    <BillingPage title="Plans" subtitle="The subscription plans: quota, boost credits and the badge each one gives.">
      <PlansView plans={plans.data} canEdit={canEdit} />
    </BillingPage>
  );
}
