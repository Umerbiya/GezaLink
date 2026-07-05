import { ListingWizard } from '@/src/components/owner/listing-wizard';
import { getServerSession } from '@Gezalink/api/auth';
import { prisma } from '@Gezalink/database';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function NewOwnerListingPage() {
  const { data: { user }, error } = await getServerSession();

  if (error || !user) {
    redirect('/auth/login?redirect=/owner/listings/new');
  }

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (!profile || profile.role !== 'direct_owner') {
    redirect('/');
  }

  return (
    <div className="py-6">
      <ListingWizard userProfile={profile} />
    </div>
  );
}
