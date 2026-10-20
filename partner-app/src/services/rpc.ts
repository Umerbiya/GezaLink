import { apiClient } from '@/lib/api';

export type Result<T> = { data: T; error: null } | { data: null; error: string };

/** Server RAISE codes → friendly copy shared across services. */
const MESSAGES: Record<string, string> = {
  not_broker: 'This account is not an approved broker.',
  not_premium: 'Only Premium brokers can perform this action.',
  forbidden: 'You do not have permission to do that.',
  not_found: 'That item could not be found.',
  listing_not_found: 'This listing is no longer available.',
  slot_taken: 'That time slot is no longer available.',
  slot_not_available: 'Only available slots can be blocked.',
  showing_not_found: 'This showing could not be found.',
  code_mismatch: 'Incorrect code. Ask the tenant to check their SMS or Notification confirmation.',
  code_required: 'The showing code must be verified before completing.',
  reason_required: 'Add a short reason before recording a no-show.',
  not_started: 'Start the showing before verifying the code or recording an outcome.',
  already_finished: 'This showing has already been completed or cancelled.',
  no_code: 'No verification code is set for this showing.',
  blocked_by_admin: 'You are restricted from new showing assignments by City Admin.',
  invalid_input: 'Please check the information and try again.',
  duplicate_application: 'You already have a pending application.',
  no_commission_rule: 'No commission rule is configured for this city yet — contact your City Admin.',
  invalid_deal_price: 'The deal price must be lower than the asking price.',
  deal_needs_expiry: 'Choose how long the deal should run.',
  deal_expiry_in_past: 'Pick a deal end time in the future.',
  deal_duration_too_long: 'Deals can run for up to 30 days.',
  invalid_status: 'Only live listings can be renewed.',
  listing_not_active: 'Only live listings can be boosted. Submit and get it approved first.',
  invalid_package: 'That boost package is unavailable.',
  invalid_bank: 'Choose a valid bank.',
  invalid_reference: 'Enter the bank transfer reference (at least 3 characters).',
  boost_pending: 'This listing already has a boost request awaiting approval.',
  // Offers / negotiation
  offer_not_found: 'This offer no longer exists.',
  offer_closed: 'This negotiation is already closed.',
  not_your_turn: "It's the tenant's turn to respond.",
  not_accepted: 'This can only be done on an accepted offer.',
  invalid_amount: 'Enter a valid amount.',
  offer_too_low: 'That amount is too low for this listing.',
  counter_limit_reached: 'This negotiation has reached its counter-offer limit. Accept or decline to continue.',
  // Agreement Code system (§9, Phase 2)
  unknown_code: 'Agreement code not recognized.',
  code_voided: 'This Agreement code has been voided.',
  code_already_consumed: 'This Agreement code has already been used on another deal.',
  wrong_owner: 'This Agreement code is not allocated to you.',
  code_not_bound: 'This agreement has no Agreement code bound to it. Re-take the photo and enter the code printed on the form.',
  invalid_state: 'This Agreement is not at the right stage for that action.',
  // Workflow rewrite (Stage 2): execution is an assignment, and the agreement / deal are keyed
  // by an accepted offer.
  not_executor: 'This showing is assigned to someone else.',
  already_started: 'This showing has already started, so it can no longer be rescheduled.',
  offer_not_accepted: 'This can only be done on an accepted offer that is not a backup.',
  not_agreement_capturer: "You can't fill or sign the agreement for this offer.",
  agreement_frozen_field: 'This agreement belongs to a different offer and cannot be changed.',
  agreement_exists: 'An agreement has already been started for this offer. Open it from the offer instead of creating a new one.',
  agreement_not_ready: 'The agreement for this offer is not ready. It must be signed by both parties and photographed first.',
  deal_exists: 'A deal has already been closed for this offer.',
  // P4.7: disputes.
  dispute_exists: 'A dispute is already open on this. Staff will contact you.',
  payout_on_hold: 'This payout is on hold while a dispute is open.',
  payout_not_disputable: 'This payout has already been paid or rejected, so it can no longer be disputed.',
  // P4.3: only the person who captured the paper AND closes the deal may skip the serial.
  code_not_entered: 'Enter the code printed on the signed agreement form to close this deal.',
  // P3.2: a listing with a reserve or a deal in verification cannot be withdrawn.
  listing_has_live_deal: 'This listing is reserved or has a deal awaiting verification, so it cannot be removed yet.',
  // P3.1: deal correction.
  deal_not_correctable: 'This deal is not waiting for a correction.',
  // P1.3: deal close is one SQL implementation for portal and partner-app.
  listing_not_closeable: 'This listing cannot be closed in its current state. It may already be closed or withdrawn.',
  commission_split_invalid: 'The commission rule for this listing is misconfigured. Contact your City Admin.',
  ambiguous_accepted_offers: 'More than one offer was accepted for this request. Open the offer you mean from the Offers tab.',
};

export const NETWORK_ERROR_MESSAGE = 'No internet connection. Check your network and try again.';

/** Matches platform-level fetch/DNS failures so we never show a raw Java/JS exception. */
function isNetworkError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('unknownhost') ||
    m.includes('network request failed') ||
    m.includes('fetch failed') ||
    m.includes('failed to fetch') ||
    m.includes('timeout') ||
    m.includes('timed out')
  );
}

/**
 * `overrides` is consulted before the shared map. A code can mean different things to different
 * calls — `code_mismatch` is the showing OTP in `verify_broker_showing_code` and the agreement
 * serial in `close_broker_deal_v2` — and one string cannot say both.
 */
export async function rpc<T>(
  fn: string,
  args?: Record<string, unknown>,
  overrides?: Record<string, string>,
): Promise<Result<T>> {
  try {
    // `fn` is a plain string here (mirrors the old `supabase.rpc(fn, args)`
    // signature every call site already relies on) while `apiClient.call` is
    // generic over the catalog-generated `RpcName` union — the cast is the
    // seam between "any RPC name, checked at the call site" (old + this
    // wrapper) and "a name from the generated catalog" (the client's own
    // type safety, still enforced for every `rpc(...)` call site by the
    // string literal they pass).
    const { data, error } = await apiClient.call<T>(fn as never, (args ?? {}) as never);
    if (error) {
      const message = error.message ?? 'Something went wrong.';
      return {
        data: null,
        error: overrides?.[message] ?? MESSAGES[message] ?? (isNetworkError(message) ? NETWORK_ERROR_MESSAGE : message),
      };
    }
    return { data: data as T, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { data: null, error: isNetworkError(message) ? NETWORK_ERROR_MESSAGE : 'Something went wrong.' };
  }
}
