import { getMyProfile } from '@Gezalink/api';
import { getCatalogAdminAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { CatalogView } from '@/components/billing/CatalogView';

export const metadata = { title: 'Catalog | Gezalink Portal' };

export default async function CatalogPage() {
  const [catalog, me] = await Promise.all([getCatalogAdminAction(), getMyProfile()]);
  if (catalog.error) return <BillingUnavailable what="The catalog" code={catalog.error.code} />;
  // `catalog.manage` is Admin only: the action refuses anyone else, this only decides whether the controls are shown (Finance reads).
  const canEdit = me.data?.role === 'admin';
  return (
    <BillingPage title="Catalog" subtitle="What can be sold and what it costs: posting fees, boosts and subscriptions.">
      <CatalogView catalog={catalog.data} canEdit={canEdit} />
    </BillingPage>
  );
}
