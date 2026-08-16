import { getBrokerDetail, getBrokerIntegrityMetrics, getMyProfile } from '@Gezalink/api';
import { BrokerDetail } from '@/components/brokers/BrokerDetail';
import { redirect, notFound } from 'next/navigation';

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
    redirect('/admin');
  }

  const { data: broker, error } = await getBrokerDetail(brokerId);

  if (error || !broker) {
    return notFound();
  }

  // §10 integrity metrics — read-only, oversight roles only. Returns null (FORBIDDEN)
  // for subcity_admin; the panel is hidden in that case.
  const { data: metrics } = await getBrokerIntegrityMetrics(brokerId);

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <BrokerDetail broker={broker as any} actorRole={actor.role} metrics={metrics} />
    </div>
  );
}
