import { listCities, getMyProfile } from '@kiraylink/api';
import { CityManager } from '@/components/geography/CityManager';
import type { PortalRole } from '@kiraylink/api';

export const metadata = {
  title: 'Geography Management | KirayLink Portal',
};

export default async function GeographyPage() {
  const { data: actor } = await getMyProfile();
  const { data: cities, error } = await listCities();

  if (error || !cities) {
    return <div className="p-6 text-red-400">Failed to load cities: {error as any}</div>;
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CityManager 
        initialCities={cities as any} 
        actorRole={actor!.role as PortalRole} 
      />
    </div>
  );
}
