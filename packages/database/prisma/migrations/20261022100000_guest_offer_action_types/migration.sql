-- Oct-19 plan P3.3, part 1 of 2: on_behalf_actions vocabulary for the phone-only customer flow.
-- Its own migration because an enum value cannot be used in the transaction that adds it.
ALTER TYPE "public"."OnBehalfActionType" ADD VALUE IF NOT EXISTS 'guest_phone_verify';
ALTER TYPE "public"."OnBehalfActionType" ADD VALUE IF NOT EXISTS 'guest_offer_draft';
ALTER TYPE "public"."OnBehalfActionType" ADD VALUE IF NOT EXISTS 'guest_offer_confirm';
