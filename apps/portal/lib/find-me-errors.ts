/**
 * `submitFindMe` answers a refusal with an English sentence under `VALIDATION_ERROR`
 * (packages/api/src/public/inquiries.ts, `FIND_ME_MESSAGES` and two literals in the function).
 * The form shows its own translation instead of printing that sentence, so each known sentence
 * maps to a key in the `findMe.errors` catalog. An unknown one, or any `INTERNAL` error, falls
 * back to `generic`.
 */
const MESSAGE_KEYS: Record<string, string> = {
  'Enter a phone, WhatsApp or Telegram contact so we can reach you.': 'contactRequired',
  'Too many requests. Please wait a little and try again.': 'rateLimited',
  'Choose an area so we know where to look.': 'areaRequired',
  'That phone number does not look right.': 'invalidPhone',
  'That Telegram handle does not look right.': 'invalidTelegram',
  'Tell us what you are looking for.': 'briefEmpty',
  'Please check the details and try again.': 'invalidDetails',
};

export function findMeErrorKey(error: { code?: string; message?: string }): string {
  return (error.message && MESSAGE_KEYS[error.message]) || 'generic';
}
