import { getMyProfile, getUserDetail, getIdentityVerifications } from '@Gezalink/api';
import { notFound, redirect } from 'next/navigation';
import { IdentityVerificationQueue } from '@/components/users/IdentityVerificationQueue';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

interface PageProps {
  params: { profileId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Identity Verification | Gezalink Portal` };
}

export default async function VerifyIdentityPage({ params }: PageProps) {
  const { profileId } = await params;
  const [{ data: actor }, { data: detail, error }, { data: docs }] = await Promise.all([
    getMyProfile(),
    getUserDetail(profileId),
    getIdentityVerifications(profileId),
  ]);

  if (!actor) redirect('/auth/login');
  if (error || !detail || !docs) notFound();

  // `verification.review`: admin and moderator. Finance reads the users surface but does not review identity.
  if (!['admin', 'moderator'].includes(actor.role)) {
    redirect('/admin/users');
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href={`/admin/users/${profileId}`}>
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Identity Verification</h1>
          <p className="text-sm text-muted-foreground">
            {detail.profile.full_name} ({detail.profile.role})
          </p>
        </div>
      </div>

      <div className="bg-card border border-border rounded-lg p-6">
        <IdentityVerificationQueue profileId={profileId} docs={docs} actorRole={actor.role} />
      </div>
    </div>
  );
}
