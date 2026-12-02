/**
 * `identity` — domain service.
 *
 * The verification service is in `verification.ts` (submit, reads, evidence), its status doors in `transitions.ts`, and the badges
 * in `badges.ts`. This file is the stable import point a contract handler or a Server Action uses.
 */

export {
  getEvidenceLinks,
  getVerificationCounts,
  getVerificationDetail,
  listMyVerifications,
  listVerificationQueue,
  requestEvidenceUpload,
  submitVerification,
} from './verification';
export { approveVerification, rejectVerification, revokeVerification } from './transitions';
export { getListingBadges, getProfileBadges, getTrustBadges, hasTrustBadge } from './badges';
