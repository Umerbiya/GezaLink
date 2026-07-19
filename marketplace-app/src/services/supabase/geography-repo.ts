import { supabase } from '@/lib/supabase';
import type { CityOption, SubCityOption } from '@/types/listing-management';

/** All cities, alphabetically sorted. Used by the city selector in the listing form. */
export async function fetchCities(): Promise<CityOption[]> {
  const { data, error } = await supabase.rpc('list_cities');
  if (error) throw error;
  return ((data as { id: string; name: string }[]) ?? []).map((r) => ({
    id: r.id,
    name: r.name,
  }));
}

/** All subcities with their parent city_id, for the cascaded location picker. */
export async function fetchSubCities(): Promise<SubCityOption[]> {
  const { data, error } = await supabase
    .from('mobile_sub_cities')
    .select('id,city_id,subcity_name,city_name')
    .order('city_name', { ascending: true })
    .order('subcity_name', { ascending: true });
  if (error) throw error;
  return (
    (data as { id: string; city_id: string; subcity_name: string; city_name: string }[]) ?? []
  ).map((r) => ({
    id: r.id,
    cityId: r.city_id,
    subcityName: r.subcity_name,
    cityName: r.city_name,
  }));
}
