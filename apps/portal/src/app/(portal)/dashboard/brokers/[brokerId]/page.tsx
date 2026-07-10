import { getBrokerDetail, getMyProfile } from '@Gezalink/api';
import { BrokerDetail } from '@/components/brokers/BrokerDetail';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface PageProps {
  params: { brokerId: string };
}

export async function generateMetadata({ params }: PageProps) {
  const { brokerId } = await params;
  return { title: `Broker Details | Gezalink Portal` };
}

export default async function BrokerDetailPage({ params }: PageProps) {
  const { brokerId } = await params;

  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const { data: broker, error } = await getBrokerDetail(brokerId);

  if (error || !broker) {
    return notFound();
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="mb-6">
        <Link href="/dashboard/brokers">
          <Button variant="ghost" className="text-muted-foreground hover:text-foreground pl-0">
            <ChevronLeft className="h-4 w-4 mr-1" /> Back to Brokers
          </Button>
        </Link>
      </div>
      <BrokerDetail broker={broker} actorRole={actor.role} />
    </div>
  );
}
