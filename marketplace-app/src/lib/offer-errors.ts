import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for the offer screens (S5.2): the codes the `engagement.*Offer*` contracts answer. This map is what `apps/api`'s
 * error-contract test reads to prove every code here is still one the server can raise. The screens show the translated `offerError.<code>`
 * string from the message catalog and fall back to this one; `offer-errors.test.ts` holds the two equal and holds this map to the error lists of
 * the contracts.
 */
const ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You are not allowed to do this.',
  account_suspended: 'Your account is suspended. You can read your offers but not change them.',
  offer_not_found: 'This offer was not found.',
  offer_not_open: 'This offer is no longer open.',
  offer_not_your_turn: 'It is not your turn. Wait for the other side to reply.',
  offer_already_open: 'You already have an open offer on this listing. Withdraw it to make a new one.',
  offer_counter_cap_reached: 'You have used all your counter-offers on this offer. Accept or decline it instead.',
  offer_amount_out_of_range: 'The amount must be within 50% below to 20% above the asking price.',
  invalid_offer: 'Check the amount, the move-in date and the lease term, then try again.',
  invalid_status: 'The listing is not in a state that allows this.',
  listing_not_found: 'This listing was not found.',
  listing_unavailable: 'This listing is not taking offers right now.',
  listing_under_offer: 'This listing is under offer. You can still message the lister.',
  cannot_offer_own_listing: 'You cannot make an offer on your own listing.',
  phone_not_verified: 'Verify your phone number before you make or answer an offer.',
  conversation_blocked: 'Offers cannot be sent between you and this person.',
  conversation_limit_reached: 'You have started many conversations today. Try again later.',
  rate_limited: 'You are doing this too often. Wait a minute and try again.',
  unauthenticated: 'Sign in to continue.',
};

export { ERROR_MESSAGES as OFFER_ERROR_MESSAGES };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

/** User-facing copy for a failed offer call, in the app's language; a transport failure says so, an unknown code gets one generic line. */
export function offerErrorMessage(err: unknown, t: Translate): string {
  const code = codeOf(err);
  if (code === 'network_error') return t('offerError.network_error');
  const key = `offerError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  if (translated && translated !== key) return translated;
  return ERROR_MESSAGES[code] ?? t('offerError.generic');
}
