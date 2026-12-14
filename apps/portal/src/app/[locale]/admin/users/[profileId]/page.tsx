import { notFound } from 'next/navigation';
import { getUserEntitlementsAction } from '@Gezalink/api/modules/billing/actions';
import { getUserDetailAction } from '@Gezalink/api/modules/identity/actions';

import { BillingUnavailable } from '@/components/billing/BillingPage';
import { EntitlementsCard } from '@/components/billing/EntitlementsCard';
import { UserAuditTrail, UserDetailView } from '@/components/users/UserDetailView';
import { UserStatusControls } from '@/components/users/UserStatusControls';

export const metadata = { title: 'User | Gezalink Portal' };

export default async function UserProfilePage({ params }: { params: Promise<{ profileId: string }> }) {
  const { profileId } = await params;
  const res = await getUserDetailAction(profileId);
  if (res.error) {
    if (res.error.message === 'user_not_found' || res.error.code === 'NOT_FOUND') notFound();
    return <BillingUnavailable what="This person" code={res.error.code} />;
  }
  const detail = res.data;

  // `entitlement.grant` is Admin and Finance. The page asks only when the caller may; the service refuses everyone else regardless.
  const stock = detail.can.grant ? await getUserEntitlementsAction({ userId: profileId }) : null;
  const canRemove = detail.can.manage_staff && detail.profile.status !== 'deleted';

  return (
    <div className="mx-auto max-w-6xl animate-in fade-in slide-in-from-bottom-4 space-y-6 py-2 duration-500">
      <UserStatusControls
        id={profileId}
        name={detail.profile.full_name || 'this person'}
        activeListings={detail.listings_active}
        openListings={detail.listings_open}
        can={detail.can}
        canRemove={canRemove}
      />
      <UserDetailView detail={detail} />
      {stock?.data ? (
        <EntitlementsCard userId={profileId} userName={detail.profile.full_name || 'this member'} stock={stock.data.stock} ledger={stock.data.ledger} />
      ) : null}
      <UserAuditTrail detail={detail} />
    </div>
  );
}
