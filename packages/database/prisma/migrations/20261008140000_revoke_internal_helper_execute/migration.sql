-- Phase 6.2 finding F1: six internal helpers were executable by anon/authenticated.
-- _broker_tier is SECURITY DEFINER and disclosed any broker's tier to an anonymous caller.
-- _is_my_customer is deliberately NOT revoked: the offers and offer_events RLS policies call it.
-- Every caller of the six below is itself SECURITY DEFINER, so the function owner keeps access.
REVOKE EXECUTE ON FUNCTION public._broker_tier(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._require_broker() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._offer_actor_label(public."OfferActorRole") FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._offer_actor_role(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._slot_bounds(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._slot_index(timestamp with time zone) FROM PUBLIC, anon, authenticated;
