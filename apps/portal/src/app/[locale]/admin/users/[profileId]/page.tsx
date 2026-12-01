import { getUserDetail, getMyProfile } from '@Gezalink/api';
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

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <UserDetail
        profile={detail.profile as any}
        auditLogs={detail.auditLogs as any}
        actorRole={actor!.role as PortalRole}
      />
    </div>
  );
}
