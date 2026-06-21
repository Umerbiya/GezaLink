import { getMyProfile } from '@kiraylink/api';
import { prisma } from '@kiraylink/database';
import { NewBrokerForm } from '@/components/brokers/NewBrokerForm';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Register Broker | KirayLink Portal' };

export default async function NewBrokerPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  // SubCity admins can only create brokers in their own subcity. We don't need to pass all subcities.
  const subCities = (actor.role === 'super_admin' || actor.role === 'city_admin')
    ? await prisma.subCity.findMany({
        ...(actor.role === 'city_admin' && {
           where: { city_id: (await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id }
        }),
        orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
        select: { id: true, name: true, city: { select: { name: true } } },
      })
    : [];

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <NewBrokerForm subCities={subCities} actorRole={actor.role} />
    </div>
  );
}
