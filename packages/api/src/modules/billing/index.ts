/**
 * `billing` — public surface.
 *
 * Re-export only what other modules may call.
 */

export { DEFAULT_SLOT_DAYS, attachedListingSlot, consumeListingSlot, hasActiveSubscription, returnListingSlot } from './entitlements';
export type { ListingSlot, ListingSlotSource, SlotListing } from './entitlements';
