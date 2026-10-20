/**
 * Ethiopian mobile number helpers. The rules are shared with partner-app and match
 * SQL `_normalize_phone` (`@Gezalink/api-client` shared/phone, P1.6); these are the
 * names this app's screens use.
 */
import { formatPhoneInternational, isValidEthiopianMobile, normalizeEthiopianPhone } from '@Gezalink/api-client';

/** Accepts 09XXXXXXXX / 07XXXXXXXX, 9XXXXXXXX, 2519XXXXXXXX, or +2519XXXXXXXX. */
export const isValidEthiopianPhone = (input: string): boolean => isValidEthiopianMobile(input);

/** E.164 (+2519XXXXXXXX) for Better Auth's `phoneNumber` plugin; unrecognized input is returned trimmed. */
export function toE164Ethiopia(input: string): string {
  return normalizeEthiopianPhone(input) ?? input.replace(/[\s-]/g, '');
}

/** Human-readable form for confirmation UI, e.g. `+251 91 234 5678`. */
export const formatEthiopianPhone = (input: string): string => formatPhoneInternational(input);
