import { z } from 'zod';
import { baseListingSchema } from './base-schemas';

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
});

/**
 * Discriminated union encompassing all listing category types.
 * Currently only property listings are supported.
 */
export const unifiedListingIntakeSchema = z.discriminatedUnion('category', [
  propertyListingSchema,
]);

export type PropertyIntakeDTO = z.infer<typeof propertyListingSchema>;
export type UnifiedIntakeDTO = z.infer<typeof unifiedListingIntakeSchema>;
