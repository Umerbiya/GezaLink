import { listFlagsAdminAction } from '@Gezalink/api/modules/admin/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { FlagsConsole } from '@/components/flags/FlagsConsole';

export const metadata = { title: 'Feature flags | Gezalink Portal' };

export default async function FlagsPage() {
  const res = await listFlagsAdminAction();
  if (res.error) return <BillingUnavailable what="The flags" code={res.error.code} />;

  const on = res.data.filter((f) => f.enabled).length;
  return (
    <BillingPage
      title="Feature flags"
      subtitle={`${on} of ${res.data.length} are on. A flag that is on for a narrower audience than everyone is a staged release; every change is kept in the audit log.`}
    >
      <FlagsConsole flags={res.data} />
    </BillingPage>
  );
}
