import { supabase } from '@/lib/supabase';
import type { SubCityOption } from '@/types/listing-management';

/** Reads the public `mobile_sub_cities` view for the location picker. */
export async function fetchSubCities(): Promise<SubCityOption[]> {
  const { data, error } = await supabase
    .from('mobile_sub_cities')
    .select('id,subcity_name,city_name')
    .order('city_name', { ascending: true })
    .order('subcity_name', { ascending: true });
  if (error) throw error;
  return ((data as { id: string; subcity_name: string; city_name: string }[]) ?? []).map((r) => ({
    id: r.id,
    subcityName: r.subcity_name,
    cityName: r.city_name,
  }));
}
