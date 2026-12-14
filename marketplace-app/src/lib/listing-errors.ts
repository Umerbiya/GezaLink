import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for everything the lister screens can hit: the listing doors, the media calls, verification. This map
 * is what `apps/api`'s error-contract test reads to prove every code here is still one the server can raise. The screens show the
 * translated `listingError.<code>` string from the message catalog and fall back to this one; `listing-errors.test.ts` holds the
 * two equal, and holds this map to the error lists of the contracts the screens call.
 */
const ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in again to continue.',
  forbidden: "You can only manage listings you've created.",
  not_found: 'This listing no longer exists.',
  invalid_status: 'This listing is not in a state where that can be done.',
  invalid_title: 'Give your listing a title of at least 10 characters.',
  invalid_price: 'Enter a valid price.',
  text_policy_violation: 'The wording you changed has terms that are not allowed on Gezalink. Rewrite it and save again.',
  invalid_sub_city: 'Choose a valid location.',
  invalid_coordinates: 'The map location is invalid. Please pick a point on the map.',
  invalid_date: 'Enter a valid date, no more than two years ahead.',
  account_suspended: 'Your account is suspended, so you cannot change listings. Contact support.',
  phone_not_verified: 'Verify your phone number before you submit a listing.',
  incomplete_listing: 'Complete the required details before you submit: a title, a price, a description of at least 80 characters and 3 photos.',
  invalid_outcome: 'Close a rental as rented and a sale as sold.',
  media_not_found: 'That photo no longer exists.',
  invalid_media_key: 'That photo could not be attached. Please upload it again.',
  too_many_photos: 'A listing can have up to 20 photos.',
  video_already_exists: 'This listing already has a video. Delete it before adding a new one.',
  unsupported_format: 'That file type is not supported. Use a photo (JPG, PNG or WebP), a PDF, or an MP4 or WebM video where a video is asked for.',
  file_too_large: 'That file is too large. Document photos and PDFs can be up to 8 MB and a listing video up to 50 MB.',
  verification_pending: 'Your document is already waiting for review. We will tell you as soon as it is decided.',
  already_verified: 'This document is already verified. You can submit a new one when it is about to end.',
  wrong_account_type: 'An ID check is for an individual account and a business licence is for an agency account.',
  invalid_document_type: 'Choose one of the accepted document types.',
  invalid_document_no: 'Enter the document number as printed on it.',
  invalid_name: 'Enter the name exactly as it is printed on the document.',
  invalid_tin: 'The TIN can contain only letters, numbers and dashes.',
  invalid_expiry: 'Enter a date in the future, as written on the document.',
  expiry_required: 'Enter the renewal date of the licence.',
  invalid_evidence_count: 'Upload one to three photos of the document, each only once.',
  invalid_evidence_key: 'One of the photos could not be attached. Please upload it again.',
  evidence_not_uploaded: 'One of the photos did not finish uploading. Please try again.',
  duration_required: 'Choose how long the listing should stay live.',
  invalid_duration: 'That duration is not on offer. Choose one of the options.',
  posting_fee_unavailable: 'Posting fees are not available for this type of listing yet. Please try again later.',
  payment_under_review: 'Your payment receipt is with us, so the listing cannot be taken back until we decide.',
  product_not_found: 'That posting fee is no longer available. Please try again.',
  product_not_available: 'That posting fee is not on sale right now.',
  price_not_set: 'That posting fee has no price yet.',
  reference_exhausted: 'We could not create the order. Please try again.',
  order_not_found: 'We could not find that order.',
  receipt_key_mismatch: 'That file does not belong to this order. Please try again.',
  invalid_sha256: 'We could not read that file. Please try again.',
  invalid_payer_name: 'Enter the name on the bank transfer.',
  invalid_paid_at: 'Enter the date you paid. It cannot be in the future.',
  receipt_not_uploaded: 'The receipt did not finish uploading. Please try again.',
  listing_not_boostable: 'Only a live listing can be boosted.',
  boost_already_applied: 'This listing already has this boost running.',
  refresh_too_soon: 'You can refresh a listing once every 24 hours.',
  boost_unavailable: 'You have none of that boost in stock. Buy one first.',
  // dec-8 M6: not named in a contract's error list (every paid action can raise it), so the test below exempts it by name.
  feature_disabled: 'Paid services are not available right now. Please try again later.',
};

export { ERROR_MESSAGES as LISTING_ERROR_MESSAGES };

/** The bare error code in whatever a repo threw (`{ message: 'phone_not_verified' }`), or `''`. */
export function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * User-facing copy for a thrown error, in the app's language: the translated `listingError.<code>` string, then the English
 * fallback above, then one generic line. A transport failure says so rather than blaming the listing.
 */
export function listingErrorMessage(err: unknown, t: Translate): string {
  const code = errorCode(err);
  if (code === 'network_error') return t('listingError.network_error');
  const key = `listingError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  // `t` falls back to the key itself when a key is missing; treat that as "no translation".
  if (translated && translated !== key) return translated;
  return ERROR_MESSAGES[code] ?? t('listingError.generic');
}
