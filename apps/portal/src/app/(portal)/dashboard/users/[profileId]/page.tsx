import { getUserDetail, getMyProfile } from '@kiraylink/api';
import { UserDetail } from '@/components/users/UserDetail';
import { notFound } from 'next/navigation';
import type { PortalRole } from '@kiraylink/api';

interface PageProps {
  params: {
    profileId: string;
  };
}

export async function generateMetadata({ params }: PageProps) {
  const resolvedParams = await params;
  return { title: `User Profile | KirayLink Portal` };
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
    <UserDetail
      profile={detail.profile as any}
      auditLogs={detail.auditLogs as any}
      actorRole={actor!.role as PortalRole}
    />
  );
}
