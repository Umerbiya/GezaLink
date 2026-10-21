-- Oct-19 plan P5.3, part 1 of 2: on_behalf_actions vocabulary for cancelling a guest offer draft.
-- Its own migration because an enum value cannot be used in the transaction that adds it.
ALTER TYPE "public"."OnBehalfActionType" ADD VALUE IF NOT EXISTS 'guest_offer_cancel';
