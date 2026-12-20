/**
 * Discovery contracts: the smart search (flag `v2_smart_search`; docs/architecture/search.md).
 *
 * All four are guest-callable GETs whose query string is the portal's own search URL (`@Gezalink/core-sdk/search` `searchQueryToParams`),
 * so the app and the web share one codec and a link copied from one is a search in the other. Values are read leniently by
 * `parseSearchQuery` (a value it cannot read is no filter, as on the web); an unknown KEY is still a 422, because the input is strict.
 * While the flag is off for the caller every one answers `feature_disabled`, and the app keeps reading `GET /v1/listings`.
 *
 * A listing row is a `mobile_listings` row, as `GET /v1/listings` returns it (the app maps it with the same `toProperty`); its photos come
 * from `GET /v1/listings/media?ids=`, as for the feed.
 */

import { defineEndpoint, z } from './define';

const str = (max: number) => z.string().max(max).optional();

/** The search URL: every key of `searchQueryToParams`, as strings. */
const searchParams = {
  q: str(200),
  literal: str(1),
  purpose: str(10),
  property_type: str(80),
  city_id: str(36),
  sub_city_id: str(36),
  neighborhood: str(100),
  min_price: str(16),
  max_price: str(16),
  bedrooms: str(3),
  bathrooms: str(3),
  min_bedrooms: str(3),
  min_bathrooms: str(3),
  min_area: str(16),
  max_area: str(16),
  has_parking: str(1),
  has_generator: str(1),
  has_water_tank: str(1),
  has_elevator: str(1),
  has_security_guard: str(1),
  has_balcony_terrace: str(1),
  is_furnished: str(1),
  verified_only: str(1),
  bbox: str(80),
  sort: str(16),
};

/** A `mobile_listings` row. Only `id` is pinned here; the view's columns are the app's `ListingRow`. */
export const searchListingRow = z.looseObject({ id: z.guid() });

const interpretedTerm = z.object({
  kind: z.string(),
  source: z.string(),
  patch: z.record(z.string(), z.unknown()),
});

export const searchInterpretation = z.object({
  /** The filters read out of the text, each with the words it came from (a chip per term). */
  terms: z.array(interpretedTerm),
  /** The words searched, each with what it was read as ("boel" → "bole"). */
  words: z.array(z.object({ input: z.string(), term: z.string() })),
  /** No listing matched every word, so these match any of them. */
  relaxed: z.boolean(),
  /** The search as it ran, in URL form: what "Apply" or a saved search should store. */
  params: z.record(z.string(), z.string()),
});

export const search = defineEndpoint({
  method: 'GET',
  path: '/search',
  auth: 'public',
  input: z.object({ ...searchParams, cursor: str(800), /** Listings per page, 1 to 48 (default 24). Keep it the same on every page of one search: the cursor is an offset. */ limit: str(3) }),
  output: z.object({
    items: z.array(searchListingRow),
    /** Page 1 only: the Premium strip (every filter matched, rotated hourly), never repeated in `items`. */
    premium: z.array(searchListingRow),
    total: z.number().int(),
    next_cursor: z.string().nullable(),
    interpretation: searchInterpretation,
  }),
  errors: ['feature_disabled'],
  summary: 'The smart search: typo-tolerant, English and Amharic, natural-language filters, 24 a page.',
});

export const mapPin = z.object({
  id: z.guid(),
  /** The point the map may draw: the true pin only when the lister allowed it, otherwise the blurred one every public read shows. */
  lat: z.number(),
  lng: z.number(),
  price: z.string(),
  purpose: z.string(),
  property_type: z.string(),
  title: z.string(),
  show_map: z.boolean(),
  image: z.string().nullable(),
});

export const searchMap = defineEndpoint({
  method: 'GET',
  path: '/search/map',
  auth: 'public',
  // `bbox` is required here: a map search is always a viewport.
  input: z.object({ ...searchParams, bbox: z.string().min(7).max(80) }),
  output: z.object({
    pins: z.array(mapPin),
    /** Every listing in the viewport, of which `pins` holds the first 300 in the search's order. */
    total: z.number().int(),
    interpretation: searchInterpretation,
  }),
  errors: ['feature_disabled'],
  summary: 'The listings in a viewport (tested against the blurred coordinates), up to 300 pins.',
});

const suggestion = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('place'),
    place: z.enum(['city', 'sub_city', 'neighborhood']),
    id: z.guid().nullable(),
    label: z.string(),
    label_am: z.string().nullable(),
    parent: z.string().nullable(),
    listings: z.number().int(),
    /** The search a pick runs, in URL form. */
    params: z.record(z.string(), z.string()),
  }),
  z.object({
    kind: z.literal('search'),
    place: z.object({ label: z.string(), label_am: z.string().nullable() }).nullable(),
    listings: z.number().int(),
    params: z.record(z.string(), z.string()),
  }),
  z.object({
    kind: z.literal('listing'),
    id: z.guid(),
    title: z.string(),
    parent: z.string().nullable(),
    image: z.string().nullable(),
    price: z.string(),
    purpose: z.string(),
  }),
]);

export const suggest = defineEndpoint({
  method: 'GET',
  path: '/search/suggest',
  auth: 'public',
  input: z.object({ q: z.string().max(100) }),
  output: z.object({
    /** The text these rows answer, normalized: drop an answer for text that has since changed. */
    text: z.string(),
    suggestions: z.array(suggestion),
  }),
  errors: ['feature_disabled'],
  summary: 'Search suggestions: places with live counts, the whole search the text reads as, and a few listings.',
});

export const countMatches = defineEndpoint({
  method: 'GET',
  path: '/search/count',
  auth: 'public',
  input: z.object(searchParams),
  output: z.object({ total: z.number().int() }),
  errors: ['feature_disabled'],
  summary: 'How many listings a search matches (the filter sheet\'s "Show 132 homes").',
});
