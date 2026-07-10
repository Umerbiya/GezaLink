import { z } from 'zod';
import { baseListingSchema, propertyStatusSchema } from './base-schemas';

const currentYear = new Date().getFullYear();

/**
 * ListingInputSchema — Real Estate variant.
 *
 * Validates pricing decimals, property characteristics (woreda, karta,
 * floor count, furnishing) and category scoping.
 */
export const propertyListingSchema = baseListingSchema.extend({
  category: z.literal('real_estate', { errorMap: () => ({ message: 'Category must be real_estate' }) }),
  woreda: z
    .string({ required_error: 'Woreda name is required for real estate listings', invalid_type_error: 'Woreda name is required for real estate listings' })
    .trim()
    .min(2, { message: 'Woreda must be at least 2 characters' }),
  karta_id: z
    .string({ required_error: 'Karta ID must be a valid string', invalid_type_error: 'Karta ID must be a valid string' })
    .trim()
    .nullish(),
  floor_count: z
    .number({ required_error: 'Floor count must be a numeric value', invalid_type_error: 'Floor count must be a numeric value' })
    .int({ message: 'Floor count must be an integer' })
    .min(0, { message: 'Floor count cannot be negative' })
    .default(0),
  is_furnished: z
    .boolean({ required_error: 'Furnished status must be a boolean', invalid_type_error: 'Furnished status must be a boolean' })
    .default(false),
  // Construction / readiness state. Optional at intake — a draft may be saved
  // before this is chosen, but it is required before submitting for review.
  property_status: propertyStatusSchema.nullish(),
  is_negotiable: z
    .boolean({ invalid_type_error: 'Negotiable status must be a boolean' })
    .default(false),
  // NOTE: `show_map` is intentionally NOT part of the intake schema. It is an
  // admin-only anti-leakage control (see mapVisibilitySchema below) and must
  // never be settable through the standard listing form.
});

/**
 * Admin-only schema for toggling a listing's exact-location visibility.
 * Kept separate from the intake schema so `show_map` can never leak into a
 * standard create/update payload.
 */
export const mapVisibilitySchema = z.object({
  listing_id: z.string().uuid({ message: 'Valid listing ID is required' }),
  show_map: z.boolean({
    required_error: 'show_map is required',
    invalid_type_error: 'show_map must be a boolean',
  }),
});

export type MapVisibilityDTO = z.infer<typeof mapVisibilitySchema>;

/**
 * Discriminated union encompassing all listing category types.
 * Currently only property listings are supported.
 */
export const unifiedListingIntakeSchema = z.discriminatedUnion('category', [
  propertyListingSchema,
]);

export type PropertyIntakeDTO = z.infer<typeof propertyListingSchema>;
export type UnifiedIntakeDTO = z.infer<typeof unifiedListingIntakeSchema>;
