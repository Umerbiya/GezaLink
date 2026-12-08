-- dec-8 M6 (GAP-003, DEAD-004): a feature flag is a switch somebody can throw, so each one needs code that reads it.
--
-- Three rows have no reader anywhere in the apps, the API or the mobile app, and `FLAG_KEYS` drops them in the same change:
--   v1_partner_sunset_notice  the partner app was deleted in S1.2
--   v2_admin_console          the console was never put behind it (the staff roles are the gate)
--   v2_moderation             the moderation console was never put behind it (same)
-- Left in place, /admin/flags would keep offering three switches that do nothing.
--
-- `v2_billing`, `v2_boosts` and `v2_subscriptions` stay: the billing services now read them (`modules/billing/flag-gate.ts`).
-- Their rows are not touched here, so the launch value (off) is whatever production already holds.
--
-- The delete goes through the audit trigger (`trg_feature_flags_audit`), so each removal leaves a `feature_flag_changed` row
-- with the old value and a NULL new value. Re-running is a no-op.
DELETE FROM public.feature_flags
 WHERE key IN ('v1_partner_sunset_notice', 'v2_admin_console', 'v2_moderation');
