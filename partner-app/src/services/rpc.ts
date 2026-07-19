import { supabase } from '@/lib/supabase';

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
    const { data, error } = await supabase.rpc(fn, args ?? {});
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
