import { listCities, getMyProfile, errorMessage } from '@Gezalink/api';
import { CityManager } from '@/components/geography/CityManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = {
  title: 'Geography Management | Gezalink Portal',
};

export default async function GeographyPage() {
  const { data: actor } = await getMyProfile();
  const { data: cities, error } = await listCities();

  if (error || !cities) {
    return <div className="p-6 text-red-400">Failed to load cities: {errorMessage(error)}</div>;
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CityManager
        initialCities={cities}
        actorRole={actor!.role as PortalRole}
      />
    </div>
  );
}
