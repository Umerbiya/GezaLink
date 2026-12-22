import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for the chat screens (S5.1): the codes the `engagement.*` contracts answer. This map is what `apps/api`'s
 * error-contract test reads to prove every code here is still one the server can raise. The screens show the translated
 * `chatError.<code>` string from the message catalog and fall back to this one; `chat-errors.test.ts` holds the two equal and holds this
 * map to the error lists of the contracts.
 */
const ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You cannot do that in this conversation.',
  account_suspended: 'Your account is suspended, so you can read your messages but not send new ones. Contact support.',
  conversation_not_found: 'This conversation does not exist, or it is not yours.',
  message_not_found: 'That message no longer exists.',
  conversation_closed: 'This listing is no longer available, so you can read this conversation but not reply.',
  conversation_blocked: 'You can\'t reply to this conversation.',
  phone_not_verified: 'Verify your phone number to message other people.',
  invalid_message: 'Write a message or add a photo.',
  message_too_long: 'A message can have up to 2,000 characters.',
  too_many_attachments: 'You can send up to 5 photos in one message.',
  invalid_attachment_key: 'That photo could not be attached. Please upload it again.',
  attachment_not_uploaded: 'A photo did not finish uploading. Please try again.',
  listing_not_found: 'This listing no longer exists.',
  listing_unavailable: 'This listing is not available, so you cannot start a conversation about it.',
  conversation_limit_reached: 'You have started many conversations. Try again later.',
  rate_limited: 'You are sending messages too fast. Wait a moment and try again.',
  edit_window_closed: 'A message can be edited for 5 minutes after you send it.',
  delete_window_closed: 'A message can be deleted for everyone for 5 minutes after you send it. You can still hide it for yourself.',
  invalid_reason: 'Choose a reason for the report.',
  invalid_note: 'A note can have up to 500 characters.',
  cannot_report_own_message: 'You cannot report your own message.',
  cannot_block_self: 'You cannot block yourself.',
  profile_not_found: 'That person no longer exists.',
  unsupported_format: 'Use a JPG, PNG or WebP photo.',
  file_too_large: 'A photo can be up to 10 MB.',
  cannot_reveal_own_listing: 'This is your own listing, so there is no number to show.',
  lister_phone_unavailable: 'This lister has no phone number on file. Send a message instead.',
  contact_channel_disabled: 'This lister does not use that way of contact. Try another, or send a message.',
  invalid_contact_channel: 'Choose Call, WhatsApp or Telegram.',
  telegram_username_required: 'Enter your Telegram username to offer Telegram.',
  telegram_username_invalid: 'A Telegram username is 5 to 32 letters, digits or underscores and starts with a letter.',
  reveal_limit_reached: "You have reached today's limit for showing phone numbers. Try again tomorrow, or message the lister.",
  analytics_not_in_plan: 'Trends and comparisons come with a plan that includes analytics.',
  too_many_events: 'Too many events in one request.',
  unauthenticated: 'Please sign in again to continue.',
};

export { ERROR_MESSAGES as CHAT_ERROR_MESSAGES };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** The bare error code in whatever a repo threw (`{ message: 'conversation_closed' }`), or `''`. */
function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

/** User-facing copy for a failed chat call, in the app's language; a transport failure says so, and an unknown code gets one generic line. */
export function chatErrorMessage(err: unknown, t: Translate): string {
  const code = codeOf(err);
  if (code === 'network_error') return t('chatError.network_error');
  const key = `chatError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  if (translated && translated !== key) return translated;
  if (!ERROR_MESSAGES[code] && typeof __DEV__ !== 'undefined' && __DEV__) {
    // The generic line hides what the server said; in development say which code had no copy.
    console.warn(`[chat-errors] no copy for error code ${JSON.stringify(code)}`, err);
  }
  return ERROR_MESSAGES[code] ?? t('chatError.generic');
}
