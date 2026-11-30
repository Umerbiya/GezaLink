/**
 * `admin` — read models.
 *
 * Cities and sub-cities are reference data owned here (master plan §4, M7).
 *
 * **Why these call SQL functions rather than `tx.city.findMany`.** `anon` and
 * `authenticated` hold no grant on `public.cities` or `public.sub_cities` (only
 * `service_role` does, and RLS is on), so a Prisma read inside `withUser` fails
 * with `42501`. `list_cities()` / `list_sub_cities()` are the `SECURITY DEFINER`
 * doors that were built for exactly this, and they return the payload shipped
 * mobile builds already read. The tables get re-homed in Stage 2; this file is
 * the only place that changes then.
 */

import type { Tx } from '../../core/tx';

export type CityRow = { id: string; name: string };
export type SubCityRow = { id: string; name: string; city_id: string; city_name: string };

export async function activeCities(tx: Tx): Promise<CityRow[]> {
  const rows = await tx.$queryRaw<{ data: CityRow[] }[]>`SELECT public.list_cities() AS data`;
  return rows[0]?.data ?? [];
}

export async function activeSubCities(tx: Tx): Promise<SubCityRow[]> {
  const rows = await tx.$queryRaw<{ data: SubCityRow[] }[]>`SELECT public.list_sub_cities() AS data`;
  return rows[0]?.data ?? [];
}
