import { listStaffAction } from '@Gezalink/api/modules/identity/actions';
import { getMyProfile } from '@Gezalink/api';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { StaffConsole } from '@/components/staff/StaffConsole';

export const metadata = { title: 'Staff | Gezalink Portal' };

export default async function StaffPage() {
  const [res, me] = await Promise.all([listStaffAction(), getMyProfile()]);
  if (res.error || !me.data) return <BillingUnavailable what="The staff list" code={res.error?.code} />;

  return (
    <BillingPage
      title="Staff"
      subtitle="Admins, moderators and finance. A revoked role closes the console on the person’s next request. Every change is in the audit log."
    >
      <StaffConsole staff={res.data} selfId={me.data.id} />
    </BillingPage>
  );
}
