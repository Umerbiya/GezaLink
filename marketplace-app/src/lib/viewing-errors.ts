import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for the viewing screens (S5.3): the codes the `engagement.*Viewing*` contracts answer. This map is what
 * `apps/api`'s error-contract test reads to prove every code here is still one the server can raise. The screens show the translated
 * `viewingError.<code>` string from the message catalog and fall back to this one; `viewing-errors.test.ts` holds the two equal and holds
 * this map to the error lists of the contracts.
 */
const ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You are not allowed to do this.',
  account_suspended: 'Your account is suspended. You can read your viewings but not change them.',
  viewing_not_found: 'This viewing was not found.',
  viewing_not_open: 'This viewing is no longer open.',
  viewing_not_your_turn: 'It is not your turn. Wait for the other side to reply.',
  viewing_already_open: 'You already have an open viewing on this listing. Cancel it to ask for a new one.',
  viewing_slots_invalid: 'Pick one to three times that do not overlap.',
  viewing_slot_too_soon: 'A viewing must start at least 2 hours from now. Pick a later time.',
  viewing_slot_too_far: 'A viewing can be at most 30 days ahead. Pick an earlier day.',
  viewing_slot_not_offered: 'That time is not one of the times on offer.',
  viewing_slot_passed: 'That time has already started. Ask for new times.',
  viewing_not_over: 'You can record how the viewing went once its time is over.',
  viewing_not_confirmed: 'Only a confirmed viewing can be added to a calendar.',
  invalid_viewing: 'Check the times and the notes, then try again.',
  listing_not_found: 'This listing was not found.',
  listing_unavailable: 'This listing is not taking viewings right now.',
  cannot_view_own_listing: 'You cannot ask to view your own listing.',
  phone_not_verified: 'Verify your phone number before you ask for or answer a viewing.',
  conversation_blocked: 'Viewings cannot be arranged between you and this person.',
  conversation_limit_reached: 'You have started many conversations today. Try again later.',
  rate_limited: 'You are doing this too often. Wait a minute and try again.',
  unauthenticated: 'Sign in to continue.',
};

export { ERROR_MESSAGES as VIEWING_ERROR_MESSAGES };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

/** User-facing copy for a failed viewing call, in the app's language; a transport failure says so, an unknown code gets one generic line. */
export function viewingErrorMessage(err: unknown, t: Translate): string {
  const code = codeOf(err);
  if (code === 'network_error') return t('viewingError.network_error');
  const key = `viewingError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  if (translated && translated !== key) return translated;
  return ERROR_MESSAGES[code] ?? t('viewingError.generic');
}
