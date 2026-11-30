/**
 * Locations contracts — the S0.3 pilot (`GET /v1/locations/cities`, `…/sub-cities`).
 *
 * Reference data owned by the `admin` module (master plan §4, M7). Both are
 * guest-callable, and both keep the payload of the v1 RPCs they replace
 * (`list_cities`, `list_sub_cities`), which stay registered under
 * `/v1/geography/*` for shipped mobile builds.
 */

import { defineEndpoint, z } from './define';

/** `z.guid()`, not `z.uuid()`: v4's `uuid` insists on an RFC version/variant nibble, and a seeded id such as
 *  `00000000-0000-0000-0000-000000000001` would turn a good row into a 500. */
export const cityRow = z.object({
  id: z.guid(),
  name: z.string(),
});

export const subCityRow = z.object({
  id: z.guid(),
  name: z.string(),
  city_id: z.guid(),
  city_name: z.string(),
});

export const listCities = defineEndpoint({
  method: 'GET',
  path: '/locations/cities',
  auth: 'public',
  input: z.object({}),
  output: z.array(cityRow),
  errors: [],
  summary: 'Active cities, alphabetical.',
});

export const listSubCities = defineEndpoint({
  method: 'GET',
  path: '/locations/sub-cities',
  auth: 'public',
  input: z.object({}),
  output: z.array(subCityRow),
  errors: [],
  summary: 'Active sub-cities with their parent city, ordered by city then name.',
});
