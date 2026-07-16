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
  code_mismatch: 'Incorrect code. Ask the tenant to check their SMS or WhatsApp confirmation.',
  code_required: 'The showing code must be verified before completing.',
  reason_required: 'Add a short reason before recording a no-show.',
  not_started: 'Start the showing before verifying the code or recording an outcome.',
  already_finished: 'This showing has already been completed or cancelled.',
  no_code: 'No verification code is set for this showing.',
  blocked_by_admin: 'You are restricted from new showing assignments by City Admin.',
  invalid_input: 'Please check the information and try again.',
  duplicate_application: 'You already have a pending application.',
};

export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) {
    return { data: null, error: MESSAGES[error.message] ?? error.message ?? 'Something went wrong.' };
  }
  return { data: data as T, error: null };
}
