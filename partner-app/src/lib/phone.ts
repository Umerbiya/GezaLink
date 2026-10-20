/**
 * Ethiopian phone helpers. The rules are shared with marketplace-app and match SQL
 * `_normalize_phone` (`@Gezalink/api-client` shared/phone, P1.6); these are the
 * names this app's screens use.
 */
import { isValidEthiopianMobile, normalizeEthiopianPhone } from '@Gezalink/api-client';

export { formatPhoneLocal, whatsappUrl } from '@Gezalink/api-client';

/** Accepts 09/07 local, bare 9/7 + 8 digits, and 251 / +251 international forms. */
export const isValidEthiopianPhone = (raw: string): boolean => isValidEthiopianMobile(raw);

/** E.164 (`+2519xxxxxxxx`) for Better Auth phone sign-in; unrecognized input is returned trimmed. */
export function toE164(raw: string): string {
  return normalizeEthiopianPhone(raw) ?? (raw ?? '').replace(/[\s-]/g, '');
}
