/**
 * `admin` — domain service.
 *
 * Every function is `(tx, actor, input)` and runs inside `withUser`. `actor` is
 * `null` for a guest.
 */

import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { activeCities, activeSubCities, type CityRow, type SubCityRow } from './queries';

/** Active cities, alphabetical. */
export async function listCities(tx: Tx, _actor: Actor | null, _input: Record<string, never>): Promise<CityRow[]> {
  // permissions: n/a — public reference data, readable by guests (same as the list_cities RPC).
  return activeCities(tx);
}

/** Active sub-cities with their parent city, ordered by city then name. */
export async function listSubCities(tx: Tx, _actor: Actor | null, _input: Record<string, never>): Promise<SubCityRow[]> {
  // permissions: n/a — public reference data, readable by guests (same as the list_sub_cities RPC).
  return activeSubCities(tx);
}
