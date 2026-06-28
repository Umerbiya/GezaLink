import { BrokerListingWizard } from '@/src/components/broker-listing-wizard';
import { getServerSession } from '@kiraylink/api/auth';
import { prisma } from '@kiraylink/database';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function NewBrokerListingPage() {
  const { data: { user }, error } = await getServerSession();

  if (error || !user) {
    redirect('/auth/login?redirect=/broker/listings/new');
  }

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (!profile || profile.role !== 'local_broker') {
    redirect('/');
  }

  return (
    <div className="py-6">
      <BrokerListingWizard userProfile={profile} />
    </div>
  );
}
