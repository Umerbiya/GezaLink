import { listSubCitiesByCity, getMyProfile } from '@kiraylink/api';
import { prisma } from '@kiraylink/database';
import { SubCityManager } from '@/components/geography/SubCityManager';
import { notFound } from 'next/navigation';
import type { PortalRole } from '@kiraylink/api';

interface PageProps {
  params: {
    cityId: string;
  };
}

export async function generateMetadata({ params }: PageProps) {
  const resolvedParams = await params;
  const city = await prisma.city.findUnique({ where: { id: resolvedParams.cityId } });
  if (!city) return { title: 'Not Found' };
  return { title: `${city.name} Sub-Cities | KirayLink Portal` };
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
    return <div className="p-6 text-red-400">Failed to load sub-cities: {error as any}</div>;
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <SubCityManager 
        cityId={city.id}
        cityName={city.name}
        initialSubCities={subCities as any} 
        actorRole={actor!.role as PortalRole} 
      />
    </div>
  );
}
