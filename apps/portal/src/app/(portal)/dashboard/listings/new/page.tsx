import { getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { ListingForm } from '@/components/listings/ListingForm';
import { redirect } from 'next/navigation';

export const metadata = { title: 'New Listing | Gezalink Portal' };

export default async function NewListingPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  // Restrict to listing-capable roles
  if (!['super_admin', 'city_admin', 'subcity_admin', 'local_broker'].includes(actor.role)) {
    redirect('/dashboard');
  }

  // Resolve assigned sub-city for subcity_admin
  let assignedSubCityId: string | undefined;
  if (actor.role === 'subcity_admin') {
    const ap = await (prisma as any).subCityAdminProfile.findUnique({
      where: { id: actor.id },
    });
    assignedSubCityId = ap?.assigned_sub_city_id;
  }

  const [subCities, brokers] = await Promise.all([
    prisma.subCity.findMany({
      orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
      select: { id: true, name: true, city: { select: { name: true } } },
    }),
    actor.role !== 'local_broker'
      ? (prisma as any).localBrokerProfile.findMany({
        where: { is_active: true, compliance_flag: false },
        select: { id: true, tier: true, profile: { select: { full_name: true, phone_number: true } } },
        orderBy: { profile: { full_name: 'asc' } },
      })
      : [],
  ]);

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ListingForm
        mode="create"
        subCities={subCities}
        brokers={brokers}
        actorRole={actor.role}
        assignedSubCityId={assignedSubCityId}
      />
    </div>
  );
}
