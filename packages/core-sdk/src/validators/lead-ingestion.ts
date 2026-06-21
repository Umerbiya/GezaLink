import { z } from 'zod';

/**
 * Ethiopian phone number validation schema.
 *
 * Accepted formats:
 *   +251911234567   (international with country code)
 *   0911234567      (local with leading zero)
 *   911234567       (raw 9-digit without prefix)
 *
 * All formats are normalized to +251XXXXXXXXX for storage.
 *
 * Rejects:
 *   - Landlines (not starting with 9 after prefix removal)
 *   - Numbers shorter/longer than 9 digits (core)
 *   - Non-numeric characters (after prefix stripping)
 */
export const ethiopianPhoneSchema = z
  .string({ required_error: 'Phone number is required', invalid_type_error: 'Phone number is required' })
  .trim()
  .transform((val) => val.replace(/[\s\-()]/g, '')) // Strip whitespace, dashes, parens
  .refine((val) => {
    // Strip +251 or 0 prefix, then validate 9-digit mobile
    let core = val;
    if (core.startsWith('+251')) core = core.slice(4);
    else if (core.startsWith('251')) core = core.slice(3);
    else if (core.startsWith('0')) core = core.slice(1);

    return /^9\d{8}$/.test(core);
  }, {
    message: 'Phone number must be a valid Ethiopian mobile number (e.g. +251911234567, 0911234567)',
  })
  .transform((val) => {
    // Normalize to international format for storage
    let core = val;
    if (core.startsWith('+251')) core = core.slice(4);
    else if (core.startsWith('251')) core = core.slice(3);
    else if (core.startsWith('0')) core = core.slice(1);
    return `+251${core}`;
  });

/**
 * LeadIngestionSchema
 *
 * Validates inbound marketplace lead payloads from anonymous prospects.
 * Enforces:
 *   - Prospect name length (2–100 chars)
 *   - Ethiopian phone syntax (localized validation + normalization)
 *   - Message length (10–500 chars) to prevent spam/empty inquiries
 *   - Optional authenticated prospect UUID
 */
export const leadIngestionSchema = z.object({
  prospectName: z
    .string({ required_error: 'Prospect name is required', invalid_type_error: 'Prospect name is required' })
    .trim()
    .min(2, { message: 'Name must be at least 2 characters' })
    .max(100, { message: 'Name cannot exceed 100 characters' }),

  prospectContact: ethiopianPhoneSchema,

  message: z
    .string({ required_error: 'Message is required', invalid_type_error: 'Message is required' })
    .trim()
    .min(10, { message: 'Message must be at least 10 characters' })
    .max(500, { message: 'Message cannot exceed 500 characters' }),

  authenticatedProspectId: z
    .string()
    .uuid({ message: 'Authenticated prospect ID must be a valid UUID' })
    .optional(),
});

export type LeadIngestionDTO = z.infer<typeof leadIngestionSchema>;
