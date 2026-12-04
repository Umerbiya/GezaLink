import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for the preference centre (S5.5): the codes the `notifications.*` contracts answer. This map is what `apps/api`'s
 * error-contract test reads to prove every code here is still one the server can raise. The screen shows the translated
 * `notifPrefsError.<code>` string from the message catalog and falls back to this one; `notification-errors.test.ts` holds the two equal and
 * holds this map to the error lists of the contracts.
 */
const ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You cannot change these settings.',
  account_suspended: 'Your account is suspended, so you can read these settings but not change them.',
  notification_locked: 'Billing and security notices cannot be switched off.',
  invalid_notification_preference: 'That setting does not exist. Reload the screen and try again.',
  invalid_notification_locale: 'That language is not available.',
  unauthenticated: 'Sign in to change your notification settings.',
};

export { ERROR_MESSAGES as NOTIFICATION_ERROR_MESSAGES };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

/** User-facing copy for a failed call, in the app's language; a transport failure says so, an unknown code gets one generic line. */
export function notificationErrorMessage(err: unknown, t: Translate): string {
  const code = codeOf(err);
  if (code === 'network_error') return t('notifPrefsError.network_error');
  const key = `notifPrefsError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  if (translated && translated !== key) return translated;
  return ERROR_MESSAGES[code] ?? t('notifPrefsError.generic');
}
