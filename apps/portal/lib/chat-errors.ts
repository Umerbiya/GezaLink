/**
 * Turns a failed chat call into the key of the copy that explains it (S5.1). A service or action carries the bare snake_case code in
 * `error.message` (`conversation_closed`, `conversation_blocked`, ...); a code with no copy of its own falls back to the generic line.
 * Pure, so `chat-errors.test.ts` can walk every code the `engagement.*` contracts can answer against both message files. The inbox screens
 * (S5.6) read it; the strings are `inbox.errors.*` in `messages/en.json` and `messages/am.json`.
 */

export function chatErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code === 'UNAUTHENTICATED' ? 'unauthenticated' : (error?.message ?? '').trim();
  return `inbox.errors.${CHAT_ERROR_CODES.includes(code) ? code : 'generic'}`;
}

/** Every code with its own line. Held to the contracts' error lists by `chat-errors.test.ts`. */
export const CHAT_ERROR_CODES: readonly string[] = [
  'forbidden', 'account_suspended', 'conversation_not_found', 'message_not_found', 'conversation_closed', 'conversation_blocked',
  'phone_not_verified', 'invalid_message', 'message_too_long', 'too_many_attachments', 'invalid_attachment_key', 'attachment_not_uploaded',
  'listing_not_found', 'listing_unavailable', 'conversation_limit_reached', 'rate_limited', 'edit_window_closed', 'delete_window_closed',
  'invalid_reason', 'invalid_note', 'cannot_report_own_message', 'cannot_block_self', 'profile_not_found', 'unsupported_format',
  'file_too_large', 'network_error', 'unauthenticated',
  // S5.4: contact reveal and analytics.
  'cannot_reveal_own_listing', 'lister_phone_unavailable', 'contact_channel_disabled', 'reveal_limit_reached', 'analytics_not_in_plan', 'too_many_events',
  // Contact preferences.
  'invalid_contact_channel', 'telegram_username_required', 'telegram_username_invalid',
];
