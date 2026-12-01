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
