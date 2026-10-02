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
  no_agreement_for_actor: 'No completed Agreement (signed + photographed) found for this listing under your account.',
  invalid_state: 'This Agreement is not at the right stage for that action.',
};

const NETWORK_ERROR_MESSAGE = 'No internet connection. Check your network and try again.';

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

export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Result<T>> {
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
      return { data: null, error: MESSAGES[message] ?? (isNetworkError(message) ? NETWORK_ERROR_MESSAGE : message) };
    }
    return { data: data as T, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { data: null, error: isNetworkError(message) ? NETWORK_ERROR_MESSAGE : 'Something went wrong.' };
  }
}
