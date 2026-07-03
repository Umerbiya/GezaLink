import { z } from 'zod';

export const PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;
export const PURPOSES = ['rent', 'sale'] as const;

export const publicListingSchema = z.object({
  // Profile / Owner mapping
  ownerPhone: z.string().regex(/^(\+251|0)[97]\d{8}$/, 'Invalid Ethiopian phone number.'),
  ownerName: z.string().min(2, 'Name must be at least 2 characters.'),

  // Core
  category: z.literal('real_estate'),
  title: z.string().min(10, 'Title must be at least 10 characters.'),
  description: z.string().min(20, 'Description must be at least 20 characters.'),
  price: z.number().positive('Price must be positive.'),
  subCity: z.string().min(1, 'Please select a sub-city.'),
  propertyType: z.enum(PROPERTY_TYPES, { message: 'Please select a property type.' }),
  purpose: z.enum(PURPOSES, { message: 'Please select rent or sale.' }),

  // Real Estate Specifics
  floorCount: z.number().min(0).optional(),
  bedrooms: z.number().min(0).optional(),
  bathrooms: z.number().min(0).optional(),
  woreda: z.string().optional(),

  // Amenities & Features
  isFurnished: z.boolean().optional(),
  hasParking: z.boolean().optional(),
  hasGenerator: z.boolean().optional(),
  hasWaterTank: z.boolean().optional(),
  hasElevator: z.boolean().optional(),
  hasSecurityGuard: z.boolean().optional(),
  hasBalconyTerrace: z.boolean().optional(),

  // Verification Documents & Media — Supabase Storage object paths (not public URLs)
  mediaUrls: z.array(z.string().min(1)).min(1, 'At least one listing photo is required.'),
  kartaId: z.string().min(3, 'Required for verification.'),
  documentUrls: z.array(z.string().min(1)).min(1, 'Proof of ownership document required.'),
});

export type PublicListingPayload = z.infer<typeof publicListingSchema>;
