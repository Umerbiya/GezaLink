-- Phase 6.2 finding F3: notify_saved_search_matches() is SECURITY DEFINER with no actor check and was
-- executable by anon/authenticated. Nothing in the repo calls it; service_role keeps EXECUTE.
REVOKE EXECUTE ON FUNCTION public.notify_saved_search_matches() FROM PUBLIC, anon, authenticated;
