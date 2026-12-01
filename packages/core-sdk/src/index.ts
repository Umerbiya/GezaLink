/**
 * @Gezalink/core-sdk
 *
 * Shared internal TypeScript library for the Gezalink monorepo.
 * Contains backend validation rules, API type definitions,
 * cryptographic utilities, and payload sanitizers.
 *
 * This package has ZERO runtime dependencies on Next.js or React,
 * making it consumable by all frontends including React Native.
 */

// ── Validators ──────────────────────────────────────────────────────────────
export {
  // Base schemas
  listingSourceSchema,
  listingStatusSchema,
  listingTierSchema,
  priceSchema,
  baseListingSchema,
  // Listing intake
  propertyListingSchema,
  unifiedListingIntakeSchema,
  // Utility
  safeParseBody,
  // Money-moving action input (P5.4)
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
} from './validators';

export type {
  PropertyIntakeDTO,
  UnifiedIntakeDTO,
} from './validators';

// ── Types ───────────────────────────────────────────────────────────────────
export { ValidationError, UnauthorizedError, DuplicateDocumentAssetError } from './types';
export type { AuthSession } from './types';

// ── Money formatting ──────────────────────────────────────────────────────────
export { formatETB } from './format/money';
export type { FormatEtbOptions } from './format/money';

// Public-marketplace price formatting (mobile parity — amount first, "ETB" trails,
// "/ month" for rentals). Distinct from the admin-side `formatETB` above.
export {
  formatEtb,
  formatEtbCompact,
  groupThousands,
  abbreviateNumber,
  priceUnitForPurpose,
} from './format/price';
export type { PriceUnit } from './format/price';

// ── SMS (Ethiopian gateways) ─────────────────────────────────────────────────
export { normalizeEthiopianPhone, normalizeMsisdn } from './sms/phone';
export { isSmsEthiopiaDelivered } from './sms/sms-response';
export type { SmsEthiopiaResponse } from './sms/sms-response';

// ── Crypto ──────────────────────────────────────────────────────────────────
export { generateFileChecksum } from './crypto';

// ── Sanitizers ──────────────────────────────────────────────────────────────
export {
  sanitizeListingPayload,
  sanitizeListingsArray,
} from './sanitizers';

// ── Network Client ──────────────────────────────────────────────────────────
export {
  createApiClient,
  ApiClientError,
} from './network';

// ── Telemetry Engine ────────────────────────────────────────────────────────
export {
  createTelemetryClient,
} from './telemetry';

export type {
  TelemetryConfig,
  SystemEvent,
  EnvironmentStatus,
  PlatformSource,
  SeverityLevel,
} from './telemetry';

// ── Feature flags (v2 S0.2) ─────────────────────────────────────────────────
export { FLAG_KEYS, featureFlagAudienceSchema, appConfigSchema } from './feature-flags';
export type { FlagKey, FeatureFlagAudience, AppConfig } from './feature-flags';

// ── Roles (v2, S1.6) ────────────────────────────────────────────────────────
export * from './roles';
