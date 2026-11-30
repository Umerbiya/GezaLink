/**
 * RPCs retired with partner-app (v2 plan S1.2, decision D3).
 *
 * These are the "Delete (broker and partner)" group of `docs/nov_30/spec/removal-inventory.md` §5:
 * only partner-app called them over HTTP. Until S1.5 deletes their `http-map.ts` entries (and
 * Stage 2 drops the SQL), the route still exists but answers `410 gone_upgrade_required` before it
 * authenticates or touches the database, so an installed partner-app build gets a stable "this
 * version is finished" answer instead of an RPC that no longer has an owner.
 *
 * Over HTTP only. The portal still reaches the same SQL in-process (`packages/api`) until S1.3/S1.4
 * delete that code.
 *
 * Not on this list, on purpose:
 *  - `get_broker_status`: it matches `get_broker_*`, but marketplace-app's auth bootstrap still calls
 *    it (`services/auth-service.ts`). It stays in the compatibility window.
 *  - `get_notification_prefs` / `update_notification_prefs`: inventory §5 keeps the notification RPCs.
 */
export const GONE_CODE = 'gone_upgrade_required';

export const PARTNER_RETIRED_RPCS: ReadonlySet<string> = new Set([
  'get_broker_context',
  'get_broker_dashboard',
  'list_broker_listings',
  'get_broker_listing',
  'upsert_broker_listing',
  'set_broker_listing_status',
  'delete_broker_listing',
  'renew_broker_listing',
  'clear_broker_deal',
  'broker_request_video_upload',
  'broker_delete_listing_video',
  'list_broker_slots',
  'block_broker_slot',
  'unblock_broker_slot',
  'get_broker_showing',
  'start_broker_showing',
  'verify_broker_showing_code',
  'complete_broker_showing',
  'reschedule_broker_showing',
  'notify_overdue_showings',
  'list_broker_deals',
  'get_broker_deal',
  'close_broker_deal_v2',
  'resubmit_broker_deal',
  'abandon_deal',
  'raise_dispute',
  'list_deal_payment_accounts_v2',
  'get_deal_commission_preview_v2',
  'get_offer_agreement',
  'save_agreement_draft',
  'capture_signed_agreement',
  'mark_agreement_tenant_signed',
  'mark_agreement_owner_signed',
  'register_agreement_photo',
  'submit_broker_application',
  'get_my_last_broker_application',
  'get_broker_notifications',
  'mark_broker_notification_read',
  'mark_all_broker_notifications_read',
  'request_broker_boost',
  'update_partner_profile',
]);
