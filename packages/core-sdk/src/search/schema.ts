/**
 * Validation for a `SearchQuery` that arrives from outside: a Server Action's argument or a contract's input. Strict, so a caller
 * cannot slip a Prisma operator (`{ sub_city_id: { not: null } }`) or an unknown key past it (`apps/portal/lib/search-filters-schema.ts`
 * explains why that matters for the legacy search, which builds a Prisma `where` straight from these fields).
 *
 * `zod/v4`, like the contracts, so the same object can be a contract's input. `z.guid()` rather than `z.uuid()`: a seeded id such as
 * `00000000-0000-0000-0000-000000000001` is not an RFC 4122 uuid and would otherwise turn a good request into a 422.
 */

import { z } from 'zod/v4';

import { AMENITY_KEYS, SEARCH_LIMITS, SEARCH_PROPERTY_TYPES, SEARCH_SORTS } from './query';

const amount = z.number().finite().nonnegative().max(1e12);
const count = z.number().int().nonnegative().max(50);
const yes = z.literal(true);

export const latLngSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const searchBoundsSchema = z
  .object({ sw: latLngSchema, ne: latLngSchema })
  .strict()
  .refine((b) => b.sw.lat <= b.ne.lat && b.sw.lng <= b.ne.lng, { message: 'invalid_bounds' });

const amenityShape = Object.fromEntries(AMENITY_KEYS.map((k) => [k, yes.optional()])) as Record<
  (typeof AMENITY_KEYS)[number],
  z.ZodOptional<typeof yes>
>;

export const searchQuerySchema = z
  .object({
    q: z.string().max(SEARCH_LIMITS.queryMaxLength).optional(),
    literal: yes.optional(),
    purpose: z.enum(['sale', 'rent']).optional(),
    property_type: z.array(z.enum(SEARCH_PROPERTY_TYPES)).min(1).max(5).optional(),
    city_id: z.guid().optional(),
    sub_city_id: z.guid().optional(),
    neighborhood: z.string().trim().min(1).max(100).optional(),
    min_price: amount.optional(),
    max_price: amount.optional(),
    bedrooms: count.optional(),
    bathrooms: count.optional(),
    min_bedrooms: count.optional(),
    min_bathrooms: count.optional(),
    min_area: amount.optional(),
    max_area: amount.optional(),
    ...amenityShape,
    is_furnished: yes.optional(),
    verified_only: yes.optional(),
    bbox: searchBoundsSchema.optional(),
    sort: z.enum(SEARCH_SORTS).optional(),
  })
  .strict();

export type ParsedSearchQuery = z.infer<typeof searchQuerySchema>;
