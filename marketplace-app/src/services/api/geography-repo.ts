import { apiClient } from '@/lib/api';
import type { CityOption, SubCityOption } from '@/types/listing-management';

/** All cities, alphabetically sorted. Used by the city selector in the listing form. */
export async function fetchCities(): Promise<CityOption[]> {
  const { data, error } = await apiClient.call<{ id: string; name: string }[]>('list_cities');
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
  }));
}

interface SubCityRow {
  id: string;
  city_id: string;
  subcity_name: string;
  city_name: string;
}

/** All subcities with their parent city_id, for the cascaded location picker.
 * `GET /v1/geography/sub-cities` — a direct read, not an RPC (see
 * `apps/api/src/routes/v1/direct-reads.ts`; distinct from the `list_sub_cities`
 * RPC, which filters to `is_active` and returns a different shape). */
export async function fetchSubCities(): Promise<SubCityOption[]> {
  const { data, error } = await apiClient.request<SubCityRow[]>('GET', '/geography/sub-cities');
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id,
    cityId: r.city_id,
    subcityName: r.subcity_name,
    cityName: r.city_name,
  }));
}
