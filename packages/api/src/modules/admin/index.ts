/**
 * `admin` — public surface. Re-export only what other modules may call.
 */

export { listCities, listSubCities } from './service';
export type { CityRow, SubCityRow } from './queries';
export {
  evaluateFlags,
  flagActorFor,
  isBillingEnforced,
  isEnabled,
  matchesAudience,
  resetFlagCache,
  FLAG_CACHE_TTL_MS,
} from './flags';
export type { FlagActor } from './flags';
