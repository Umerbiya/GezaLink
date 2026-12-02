/**
 * `identity` — public surface.
 *
 * Re-export only what other modules may call. `listings` asks `hasTrustBadge` for auto-publish eligibility; nothing outside this
 * module reads `verifications` or computes a badge.
 */

export {
  getListingBadges,
  getProfileBadges,
  getTrustBadges,
  hasDocumentBadge,
  hasTrustBadge,
  LISTING_BADGES,
  STATUS_BADGES,
  TRUST_BADGES,
} from './badges';
export type { ListingBadge, ListingBadges, ProfileBadges, StatusBadge, TrustBadge } from './badges';

export {
  getEvidenceLinks,
  getVerificationCounts,
  getVerificationDetail,
  listMyVerifications,
  listVerificationQueue,
  nameMatchFor,
  requestEvidenceUpload,
  submitVerification,
  VERIFICATION_PAGE_SIZE,
  VERIFICATION_TABS,
} from './verification';
export type {
  EvidenceLink,
  EvidenceUploadSlot,
  MyVerifications,
  SubmitVerificationInput,
  VerificationCounts,
  VerificationDeps,
  VerificationDetail,
  VerificationItem,
  VerificationQueue,
  VerificationQueueRow,
  VerificationSubject,
  VerificationTab,
} from './verification';

export { approveVerification, rejectVerification, revokeVerification } from './transitions';

export {
  ACCOUNT_TYPES_FOR_KIND,
  bestNameMatch,
  compareNames,
  DOCUMENT_TYPES,
  EVIDENCE_RETENTION_DAYS,
  REJECTION_REASONS,
  REVOCATION_REASONS,
  SUBMITTABLE_KINDS,
  VERIFICATION_KINDS,
} from './rules';
export type { NameMatch, RejectionReason, RevocationReason, SubmittableKind, VerificationKind, VerificationStatus } from './rules';

// S3.5: the agency account.
export { becomeAgency, getMyAgency, isSlugAvailable, updateAgency } from './agency';
export type { AgencyFields, MyAgency } from './agency';
export { AGENCY_LANGUAGES, isValidSlug, slugify } from './rules';
