import { listSubCitiesByCity, getMyProfile, errorMessage } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { SubCityManager } from '@/components/geography/SubCityManager';
import { notFound } from 'next/navigation';
import type { PortalRole } from '@Gezalink/api';

interface PageProps {
  params: {
    cityId: string;
  };
}

export async function generateMetadata({ params }: PageProps) {
  const resolvedParams = await params;
  const city = await prisma.city.findUnique({ where: { id: resolvedParams.cityId } });
  if (!city) return { title: 'Not Found' };
  return { title: `${city.name} Sub-Cities | Gezalink Portal` };
}

export default async function SubCitiesPage({ params }: PageProps) {
  const resolvedParams = await params;
  const [{ data: actor }, { data: subCities, error }, city] = await Promise.all([
    getMyProfile(),
    listSubCitiesByCity(resolvedParams.cityId),
    prisma.city.findUnique({ where: { id: resolvedParams.cityId } }),
  ]);

  if (!city) notFound();
  if (error || !subCities) {
    return <div className="p-6 text-red-400">Failed to load sub-cities: {errorMessage(error)}</div>;
  }

  // `location.manage`: Admin only (v2 has no per-city scope).
  const canEdit = actor?.role === 'admin';

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <SubCityManager
        cityId={city.id}
        cityName={city.name}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SubCityItem._count still names the v1 counts (subcity_admins, local_brokers) the query no longer returns (follow-up: align that type)
        initialSubCities={subCities as any}
        actorRole={actor!.role as PortalRole}
        canEdit={canEdit}
      />
    </div>
  );
}
