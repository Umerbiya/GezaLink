import { z } from 'zod';
import { hasOversizedArray } from '@Gezalink/core-sdk/input-size';
import type { SearchFilters } from '@/lib/marketplace-types';

/**
 * Server-side validation for the public marketplace Server Actions
 * (`loadMoreListings`, `fetchMapView`, `hydrateListingCards`).
 *
 * A Server Action is a public POST endpoint: its arguments are whatever the
 * caller sends, not what `parseSearchFilters` produced. `buildWhere` assigns
 * filter fields straight into a Prisma `where`, so an unchecked object such as
 * `{ sub_city_id: { not: null } }` would arrive as a Prisma operator. Every
 * field is pinned to the shape the URL parser can emit; anything else rejects
 * the whole input and the action returns an empty result.
 */

const amount = z.number().finite().nonnegative().max(1e12);
const count = z.number().int().nonnegative().max(50);

export const searchFiltersSchema = z
  .object({
    q: z.string().max(200).optional(),
    property_type: z
      .array(z.enum(['house', 'apartment', 'condo', 'commercial', 'land']))
      .max(5)
      .optional(),
    purpose: z.enum(['sale', 'rent']).optional(),
    sub_city_id: z.string().uuid().optional(),
    city_id: z.string().uuid().optional(),
    min_price: amount.optional(),
    max_price: amount.optional(),
    bedrooms: count.optional(),
    bathrooms: count.optional(),
    min_area: amount.optional(),
    max_area: amount.optional(),
    has_parking: z.literal(true).optional(),
    has_generator: z.literal(true).optional(),
    has_water_tank: z.literal(true).optional(),
    has_elevator: z.literal(true).optional(),
    has_security_guard: z.literal(true).optional(),
    has_balcony_terrace: z.literal(true).optional(),
    is_furnished: z.literal(true).optional(),
    sort: z.enum(['newest', 'price_asc', 'price_desc', 'relevance']).optional(),
  })
  .strict();

const latLng = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const boundsSchema = z.object({ sw: latLng, ne: latLng }).strict();

/** Opaque to the client: a bare uuid (pre-S4.5) or the base64url cursor of `modules/discovery/ranking.ts`. `searchListings` validates the content. */
export const cursorSchema = z.string().min(1).max(800).regex(/^[A-Za-z0-9_-]+$/);

/**
 * Guest favorites / recently-viewed IDs. Bounded in count and length; a stale
 * non-UUID entry in localStorage is dropped by `getListingCardsByIds`, not
 * treated as a reason to show nothing.
 */
export const listingIdsSchema = z.preprocess((ids) => (hasOversizedArray(ids) ? null : ids), z.array(z.string().max(64)).max(200));

export type Bounds = z.infer<typeof boundsSchema>;

export function parseFilters(input: unknown): SearchFilters | null {
  // `tier` was a v1 filter (S2.4 removed it). A tab opened before the deploy can still send it; drop it
  // rather than let the strict schema reject the whole search.
  if (hasOversizedArray(input)) return null;
  let raw = input;
  if (raw && typeof raw === 'object' && 'tier' in raw) {
    const { tier: _legacy, ...rest } = raw as Record<string, unknown>;
    void _legacy;
    raw = rest;
  }
  const res = searchFiltersSchema.safeParse(raw ?? {});
  return res.success ? res.data : null;
}

export function parseMapViewInput(
  bounds: unknown,
  filters: unknown,
): { bounds: Bounds; filters: SearchFilters } | null {
  const b = boundsSchema.safeParse(bounds);
  const f = parseFilters(filters);
  return b.success && f ? { bounds: b.data, filters: f } : null;
}
