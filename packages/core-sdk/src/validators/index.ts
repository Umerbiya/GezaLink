import { z, ZodError, ZodTypeAny } from 'zod';
import { ValidationError } from '../types/errors';

/**
 * Safely parses a request body against a Zod schema.
 * On validation failure it throws ValidationError with a flattened error dictionary
 * suitable for turning into a 400 Bad Request response without leaking stack traces.
 */
export function safeParseBody<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  try {
    return schema.parse(body);
  } catch (e) {
    if (e instanceof ZodError) {
      const flattened: Record<string, string> = {};
      for (const issue of e.issues) {
        // Join path segments with dot notation (e.g. "price" or "address.city").
        const key = issue.path.join('.');
        // Use Zod's message if present, otherwise a generic fallback.
        flattened[key] = issue.message || 'Invalid value';
      }
      throw new ValidationError(flattened);
    }
    // Re‑throw unexpected errors.
    throw e;
  }
}

// ── Base Schemas ────────────────────────────────────────────────────────────
export {
  listingSourceSchema,
  listingStatusSchema,
  listingTierSchema,
  propertyStatusSchema,
  priceSchema,
  baseListingSchema,
} from './base-schemas';

// ── Listing Intake Schemas ──────────────────────────────────────────────────
export {
  propertyListingSchema,
  unifiedListingIntakeSchema,
  mapVisibilitySchema,
} from './listing-input';

export type {
  PropertyIntakeDTO,
  UnifiedIntakeDTO,
  MapVisibilityDTO,
} from './listing-input';

// ── Money-moving action input (P5.4) ────────────────────────────────────────
export {
  moneyAmount,
  fractionField,
  uuidField,
  requestAdjustmentSchema,
  approveVarianceExceptionSchema,
  submitCommissionPaymentSchema,
  confirmCommissionPaidSchema,
  settlePayoutSchema,
  rejectPayoutSchema,
  approvePayoutSchema,
  createCommissionRuleSchema,
  proposeCommissionOverrideSchema,
  boostPackageSchema,
  boostRequestIdSchema,
  rejectBoostRequestSchema,
  raiseDisputeSchema,
  resolveDisputeSchema,
} from './finance-input';
