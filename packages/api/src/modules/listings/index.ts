/**
 * `listings` — public surface.
 *
 * Re-export only what other modules may call. The status doors are the whole of how another module changes a listing:
 * billing calls `onOrderConfirmed`, engagement calls `markUnderOffer` (S5.2), the moderation UI calls the moderator doors.
 */

export {
  createListing,
  getListing,
  listMyListings,
  updateListing,
} from './service';
export type { CreateListingInput, MetadataInput, UpdateListingInput } from './service';

export {
  approveListing,
  archiveListing,
  cancelSubmission,
  markClosed,
  markUnderOffer,
  onOrderConfirmed,
  pauseListing,
  rejectListing,
  removeListing,
  renewListing,
  reopenListing,
  resumeListing,
  submitListing,
} from './transitions';
export type { DoorResult } from './transitions';

export { approveRevision, rejectRevision, withdrawRevision } from './revisions';

export {
  addMedia,
  deleteMedia,
  listMedia,
  requestVideoSlot,
  setMediaOrder,
  setPrimaryMedia,
} from './media';
export type { MediaItem } from './media';

export type { ListingDetail, MyListing } from './shape';
export {
  assessMaterialChange,
  missingForSubmit,
  parseRejection,
  REJECTION_REASONS,
} from './rules';
export type { ListingStatus } from './rules';

// S3.2: the automated checks and auto-publish.
export {
  autoPublishEligibility,
  CHECK_NAMES,
  evaluateChecks,
  getLatestChecks,
  previewChecks,
  recheckListing,
  reviewInPending,
  runChecks,
  shouldSpotCheck,
} from './checks';
export type { CheckReport, CheckResult, CheckSummary, Eligibility, IneligibleReason } from './checks';
export { analyzeThumbnail, hammingDistance, isBlankImage, perceptualHash, PHASH_MATCH_DISTANCE, PHASH_SIZE } from './media-analysis';
export type { MediaAnalysis } from './media-analysis';

// S3.3: the moderation console's reads and the spot-check verdict (the decisions are the doors above).
export {
  getModerationCounts,
  getModerationDetail,
  listModerationQueue,
  MODERATION_PAGE_SIZE,
  MODERATION_TABS,
  reviewSpotCheck,
} from './moderation';
export type {
  ListerSummary,
  ModerationCounts,
  ModerationDecision,
  ModerationDetail,
  ModerationMedia,
  ModerationQueue,
  ModerationQueueRow,
  ModerationReport,
  ModerationTab,
  PhotoMatch,
} from './moderation';
