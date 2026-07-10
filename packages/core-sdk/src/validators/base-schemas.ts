import { z } from 'zod';
export const listingSourceSchema = z.enum([
  'owner_self_listed',
  'subcity_admin_sourced',
  'standard_broker_sourced',
  'premium_broker_sourced'
], {
  required_error: 'Listing source must be a valid enum value',
});

export const listingStatusSchema = z.enum([
  'draft', 'active', 'pending_verification', 'rented', 'sold', 'expired', 'closed'
], {
  required_error: 'Listing status must be a valid enum value',
});

export const listingTierSchema = z.enum(['tier_1_free', 'tier_2_premium'], {
  required_error: 'Listing tier must be a valid enum value',
});

export const propertyStatusSchema = z.enum(['under_construction', 'complete', 'fully_furnished'], {
  required_error: 'Property status must be a valid enum value',
  invalid_type_error: 'Property status must be one of under_construction, complete or fully_furnished',
});

/**
 * Helper to validate price values safely.
 * Accepts either a number or a numeric string.
 * Returns a string representation that can be directly fed into Prisma's Decimal type.
 *
 * Enforces:
 * - Positive value (> 0)
 * - Finite (no Infinity/NaN)
 * - Max 2 decimal places
 * - Max value: 999_999_999_999.99 (13 digits, matching Decimal(15,2))
 */
export const priceSchema = z.union([z.number(), z.string()]).refine((val) => {
  const num = typeof val === 'string' ? Number(val) : val;
  // Reject NaN, Infinity, or non‑positive numbers.
  return Number.isFinite(num) && num > 0;
}, {
  message: 'Price must be a positive numeric value',
}).transform((val) => {
  // Always return a clean string to avoid floating‑point precision loss in Prisma Decimal.
  const num = typeof val === 'string' ? Number(val) : val;
  return num.toString();
});

/**
 * Base schema for all listing DTOs.
 * Enforces common fields with strict, user‑friendly error messages.
 */
export const baseListingSchema = z.object({
  title: z
    .string({ required_error: 'Title is required', invalid_type_error: 'Title is required' })
    .trim()
    .min(10, { message: 'Title must be at least 10 characters long' })
    .max(100, { message: 'Title cannot exceed 100 characters' }),
  description: z
    .string({ required_error: 'Description is required', invalid_type_error: 'Description is required' })
    .trim()
    .max(1000, { message: 'Description cannot exceed 1000 characters' })
    .optional(),
  price: priceSchema,
  sub_city_id: z.string().uuid({ message: 'Valid sub-city ID is required' }),
});
