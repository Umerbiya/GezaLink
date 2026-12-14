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
  saveDraft,
  updateListing,
} from './service';
export type { CreateListingInput, MetadataInput, SaveDraftInput, UpdateListingInput } from './service';

export { getDashboardOverview, EXPIRING_WINDOW_DAYS, STALE_DRAFT_DAYS } from './dashboard';
export type { AttentionItem, AttentionKind, DashboardOverview, ExpiringItem } from './dashboard';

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
export type { DoorResult, OrderSummary } from './transitions';
export { getSubmitPlan } from './plan';
export type { SubmitKind, SubmitMode, SubmitPlan } from './plan';

export { approveRevision, rejectRevision, withdrawRevision } from './revisions';

export {
  addMedia,
  deleteMedia,
  listMedia,
  MAX_PHOTO_BYTES,
  requestVideoSlot,
  setMediaOrder,
  setPrimaryMedia,
} from './media';
export type { MediaItem } from './media';

export type { ListingDetail, MyListing } from './shape';
export {
  assessMaterialChange,
  BULK_ACTIONS,
  BULK_FROM,
  BULK_LIMIT,
  MAX_PHOTOS,
  MIN_DESCRIPTION_CHARS,
  MIN_PHOTOS,
  MIN_TITLE_CHARS,
  missingForSubmit,
  parseRejection,
  REJECTION_REASONS,
} from './rules';
export type { BulkAction, BulkResult, ListingStatus } from './rules';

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
  PhotoDiff,
  PhotoMatch,
} from './moderation';
