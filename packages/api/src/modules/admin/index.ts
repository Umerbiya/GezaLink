/**
 * `admin` — public surface. Re-export only what other modules may call.
 */

export { listCities, listSubCities } from './service';
export type { CityRow, SubCityRow } from './queries';
