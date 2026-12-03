import { getUserDetail, getMyProfile } from '@Gezalink/api';
import { getUserEntitlementsAction } from '@Gezalink/api/modules/billing/actions';
import { EntitlementsCard } from '@/components/billing/EntitlementsCard';
import { UserDetail } from '@/components/users/UserDetail';
import { notFound } from 'next/navigation';
import type { PortalRole } from '@Gezalink/api';

interface PageProps {
  params: {
    profileId: string;
  };
}

export async function generateMetadata({ params }: PageProps) {
  const resolvedParams = await params;
  return { title: `User Profile | Gezalink Portal` };
}

export default async function UserProfilePage({ params }: PageProps) {
  const resolvedParams = await params;
  const [{ data: detail, error }, { data: actor }] = await Promise.all([
    getUserDetail(resolvedParams.profileId),
    getMyProfile(),
  ]);

  if (error || !detail) {
    notFound();
  }

  // `entitlement.grant` is Admin and Finance; a moderator reaches this page (to suspend) but is not shown the money. Staff accounts
  // hold no stock, so their pages have no card. The service refuses everyone else whatever this decides.
  const profile = detail.profile as { id: string; full_name?: string | null; role?: string | null };
  const canSeeStock = (actor!.role === 'admin' || actor!.role === 'finance') && profile.role === 'user' && profile.id !== actor!.id;
  const stock = canSeeStock ? await getUserEntitlementsAction({ userId: resolvedParams.profileId }) : null;

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <UserDetail
        profile={detail.profile as any}
        auditLogs={detail.auditLogs as any}
        actorRole={actor!.role as PortalRole}
      />
      {stock?.data ? (
        <EntitlementsCard
          userId={resolvedParams.profileId}
          userName={profile.full_name || 'this member'}
          stock={stock.data.stock}
          ledger={stock.data.ledger}
        />
      ) : null}
    </div>
  );
}
